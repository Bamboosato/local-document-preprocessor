import { useEffect, useMemo, useRef, useState } from 'react';
import { ResultCard } from './components/ResultCard';
import { WebPageInput } from './components/WebPageInput';
import { defaultOptions } from './converter/defaultOptions';
import {PwaStatus,usePwaState} from './components/PwaStatus';
import { SelectionDialog } from './components/SelectionDialog';
import {JsonSelectionDialog} from './components/JsonSelectionDialog';
import {JsonWorkerClient} from './json/JsonWorkerClient';
import {defaultJsonSettings,isJsonFile,pointerLabel} from './json/contracts';
import {
  ConverterWorkerClient,
  WorkerConversionError,
} from './converter/ConverterWorkerClient';
import {
  MAX_FILE_COUNT,
  MAX_FILE_SIZE_BYTES,
  SUPPORTED_EXTENSIONS,
  type ConversionOptions,
  type ConversionErrorCode,
  type ConversionResult,
  type DocumentInspection,
  type DocumentSelection,
} from './converter/contracts';
import { conversionErrorMessage } from './converter/errors';
import { processSequentially } from './conversion/processQueue';
import { formatBytes } from './utils/files';
import type { PwaPhase } from './pwa/client';

const pwaBadgeLabels: Partial<Record<PwaPhase, string>> = {
  preparing: 'オフライン準備中',
  updating: '更新を準備中',
  waiting: '更新できます',
  ready: 'オフライン可',
};

type ItemStatus =
  | 'inspecting'
  | 'queued'
  | 'converting'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'cancelled';

interface QueueItem {
  settingsVersion?:number;
  id: string;
  name: string;
  size: number;
  originalUpdatedAt: number;
  file?: File;
  status: ItemStatus;
  result?: ConversionResult;
  errorCode?: ConversionErrorCode;
  inspection?: DocumentInspection;
  selection?: DocumentSelection;
  options?: ConversionOptions;
}

const STATUS_LABELS: Record<ItemStatus, string> = {
  inspecting: '構造確認中',
  queued: '待機中',
  converting: '変換中',
  completed: '変換成功（要原本照合）',
  partial: '一部変換（要原本照合）',
  failed: '変換できませんでした',
  cancelled: 'キャンセル済み',
};

function createId(): string {
  return crypto.randomUUID();
}

function selectionSummary(
  inspection: DocumentInspection,
  selection: DocumentSelection,
): string {
  if (selection.mode === 'range') {
    return `${selection.start}〜${selection.end}${inspection.selectionKind === 'slides' ? '枚目' : 'ページ'}`;
  }
  if (selection.mode === 'sheets') return `${selection.sheetNames.length}シート`;
  if (inspection.selectionKind === 'document') return '文書全体';
  if (inspection.selectionKind === 'sheets') return 'すべてのシート';
  return `すべて（${inspection.totalUnits ?? 0}${inspection.selectionKind === 'slides' ? '枚' : 'ページ'}）`;
}

export default function App() {
  const pwa=usePwaState();
  const updateReady = pwa.phase === 'waiting';
  const updatePreparing = pwa.phase === 'updating';
  const showPwaSpinner = pwa.phase === 'preparing' || updatePreparing;
  const offlineBadgeText = pwaBadgeLabels[pwa.phase] ?? 'オフライン未確認';
  const [inputMode, setInputMode] = useState<'file' | 'web'>('file');
  const [webBusy, setWebBusy] = useState(false);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [isConverting, setIsConverting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [selectionNotice, setSelectionNotice] = useState('');
  const [dialogItemId, setDialogItemId] = useState<string | undefined>();
  const workerClientRef = useRef<ConverterWorkerClient | undefined>(undefined);
  const jsonClientRef=useRef<JsonWorkerClient|undefined>(undefined);
  const documentClient=()=>workerClientRef.current??(workerClientRef.current=new ConverterWorkerClient());
  const jsonClient=()=>jsonClientRef.current??(jsonClientRef.current=new JsonWorkerClient());
  const abortControllerRef = useRef<AbortController | undefined>(undefined);
  const inspectionAbortControllerRef = useRef<AbortController | undefined>(undefined);
  const inspectionGenerationRef = useRef(0);
  const runIdRef = useRef(0);
  const convertingRef=useRef(false);

  const queuedCount = useMemo(
    () => items.filter((item) => item.status === 'queued' && item.file).length,
    [items],
  );
  const resultItems = items.filter(
    (item): item is QueueItem & { result: ConversionResult } =>
      Boolean(item.result),
  );
  const isInspecting = items.some((item) => item.status === 'inspecting');

  useEffect(
    () => () => {
      abortControllerRef.current?.abort();
      inspectionAbortControllerRef.current?.abort();
      workerClientRef.current?.dispose();
      jsonClientRef.current?.dispose();
    },
    [],
  );

  const replaceSelection = (files: File[]) => {
    if (isConverting || convertingRef.current) {
      return;
    }

    const accepted = files.slice(0, MAX_FILE_COUNT);
    const rejectedCount = Math.max(0, files.length - MAX_FILE_COUNT);
    inspectionGenerationRef.current += 1;
    inspectionAbortControllerRef.current?.abort();
    inspectionAbortControllerRef.current = undefined;
    jsonClientRef.current?.cancel();
    if (items.some((item) => item.status === 'inspecting')) {
      workerClientRef.current?.cancel();
      jsonClientRef.current?.cancel();
    }
    const generation = inspectionGenerationRef.current;
    const nextItems = accepted.map<QueueItem>((file) => {
      if (file.size > MAX_FILE_SIZE_BYTES) {
        return {
          id: createId(),
          name: file.name,
          size: file.size,
          originalUpdatedAt: file.lastModified,
          status: 'failed',
          errorCode: 'appFileTooLarge',
        };
      }

      return {
        id: createId(),
        name: file.name,
        size: file.size,
        originalUpdatedAt: file.lastModified,
        file,
        status: 'inspecting',
      };
    });
    const oversizedCount = nextItems.filter(
      (item) => item.errorCode === 'appFileTooLarge',
    ).length;
    const notices: string[] = [];
    if (rejectedCount > 0) {
      notices.push(`上限は ${MAX_FILE_COUNT} ファイルです。末尾 ${rejectedCount} ファイルを追加しませんでした。`);
    }
    if (oversizedCount > 0) {
      notices.push(`${oversizedCount} ファイルは 50 MiB を超えるため変換対象外です。`);
    }

    setItems(nextItems);
    setDialogItemId(undefined);
    setSelectionNotice(notices.join(' '));

    const inspectable = nextItems.filter(
      (item): item is QueueItem & { file: File } => item.status === 'inspecting' && Boolean(item.file),
    );
    if (inspectable.length === 0) return;

    const controller = new AbortController();
    inspectionAbortControllerRef.current = controller;

    void (async () => {
      for (const item of inspectable) {
        try {
          const inspection = await (isJsonFile(item.name)?jsonClient():documentClient()).inspect(item.file, controller.signal);
          if (generation !== inspectionGenerationRef.current) return;
          setItems((current) =>
            current.map((currentItem) =>
              currentItem.id === item.id
                ? {
                    ...currentItem,
                    status: inspection.json&&inspection.jsonInitialValid===false?'failed':'queued',
                    errorCode:inspection.json&&inspection.jsonInitialValid===false?'resourceLimit':undefined,
                    inspection,
                    selection: { mode: 'all' },
                    options: defaultOptions(inspection),
                    settingsVersion:0,
                  }
                : currentItem,
            ),
          );
          if (inspectable.length === 1) setDialogItemId(item.id);
        } catch (error) {
          if (generation !== inspectionGenerationRef.current || controller.signal.aborted) return;
          const code = error instanceof WorkerConversionError ? error.code : 'unknown';
          const errorCode = isJsonFile(item.name) &&
            ['unknown', 'initializationFailed', 'conversionFailed', 'invalidSelection'].includes(code)
            ? 'jsonInspectionFailed'
            : code;
          setItems((current) =>
            current.map((currentItem) =>
              currentItem.id === item.id
                ? { ...currentItem, status: 'failed', errorCode }
                : currentItem,
            ),
          );
        }
      }
      if (generation === inspectionGenerationRef.current) {
        inspectionAbortControllerRef.current = undefined;
      }
    })();
  };

  const patchItem = (id: string, patch: Partial<QueueItem>, runId: number,settingsVersion:number|undefined) => {
    if (runId !== runIdRef.current) {
      return;
    }
    setItems((current) =>
      current.map((item) => (item.id === id&&item.settingsVersion===settingsVersion ? { ...item, ...patch } : item)),
    );
  };

  const startConversion = async () => {
    const runnable = items.filter(
      (item): item is QueueItem & {
        file: File;
        selection: DocumentSelection;
        options: ConversionOptions;
      } =>
        item.status === 'queued' &&
        Boolean(item.file) &&
        Boolean(item.selection) &&
        Boolean(item.options),
    );
    if (runnable.length === 0 || isConverting || convertingRef.current || isInspecting || dialogItemId || !pwa.canConvert) {
      return;
    }

    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    convertingRef.current=true;
    setIsConverting(true);

    try {
      await processSequentially(
        runnable,
        (item, signal) => isJsonFile(item.name)?jsonClient().convert(item.file,item.options.json??defaultJsonSettings,signal):documentClient().convert(item.file, item.selection, item.options, signal),
        {
          onStart: (item) =>
            patchItem(item.id, { status: 'converting', errorCode: undefined }, runId,item.settingsVersion),
          onSuccess: (item, result) => {
            const status =
              result.quality.disposition === 'success'
                ? 'completed'
                : result.quality.disposition;
            patchItem(item.id, { status, result }, runId,item.settingsVersion);
          },
          onError: (item, error) => {
            const errorCode =
              error instanceof WorkerConversionError ? error.code : 'unknown';
            patchItem(item.id, { status: 'failed', errorCode }, runId,item.settingsVersion);
          },
        },
        abortController.signal,
      );
    } finally {
      if (runId === runIdRef.current) {
        convertingRef.current=false;
        setIsConverting(false);
        abortControllerRef.current = undefined;
      }
    }
  };

  const cancelConversion = () => {
    if (!isConverting && !convertingRef.current) {
      return;
    }

    runIdRef.current += 1;
    convertingRef.current=false;
    abortControllerRef.current?.abort();
    abortControllerRef.current = undefined;
    workerClientRef.current?.cancel();
    jsonClientRef.current?.cancel();
    setItems((current) =>
      current.map((item) =>
        item.status === 'queued' || item.status === 'converting'
          ? { ...item, status: 'cancelled' }
          : item,
      ),
    );
    setIsConverting(false);
  };

  const clearAll = () => {
    jsonClientRef.current?.cancel();
    if (isConverting || convertingRef.current) {
      cancelConversion();
    }
    inspectionGenerationRef.current += 1;
    inspectionAbortControllerRef.current?.abort();
    inspectionAbortControllerRef.current = undefined;
    if (items.some((item) => item.status === 'inspecting')) {
      workerClientRef.current?.cancel();
    }
    setItems([]);
    setDialogItemId(undefined);
    setSelectionNotice('');
  };

  const dialogItem = dialogItemId
    ? items.find(
        (item): item is QueueItem & {
          inspection: DocumentInspection;
          selection: DocumentSelection;
        } =>
          item.id === dialogItemId && Boolean(item.inspection) && Boolean(item.selection),
      )
    : undefined;

  return (
      <div className="app-shell">
      <header className="hero">
        <div className="hero-copy">
          <div className="hero-title-row">
            <h1>Local Document Preprocessor</h1>
            <div className="hero-badges">
              <div className="privacy-badge" aria-label="ファイルは端末内で処理">
                <svg
                  className="privacy-badge-icon"
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 3 19 6v5c0 4.6-3 8.3-7 10-4-1.7-7-5.4-7-10V6l7-3Z" />
                  <path d="m9.5 12 1.6 1.6 3.5-3.5" />
                </svg>
                ファイルは端末内で処理
              </div>
              <span className={`offline-badge${updatePreparing || updateReady ? ' offline-badge--update' : ''}`}>
                {showPwaSpinner && <span className="offline-badge-spinner" aria-hidden="true" />}
                {offlineBadgeText}
              </span>
            </div>
          </div>
          <div className="hero-description">
            <p>文書をテキストに変換します。</p>
            <p className="hero-update-notice" role="status">
              <span className={updateReady ? undefined : 'hero-update-hidden'}>変換結果があれば保存し、アプリを開きなおしてください。</span>
            </p>
          </div>
        </div>
      </header>

      <main>
        <div className="tabs input-modes" role="group" aria-label="入力方法">
          <button type="button" aria-pressed={inputMode === 'file'} aria-controls="file-workspace" onClick={() => setInputMode('file')}>ファイル</button>
          <button type="button" aria-pressed={inputMode === 'web'} aria-controls="web-workspace" onClick={() => setInputMode('web')}>Webページ</button>
        </div>
        <div id="file-workspace" className="input-workspace" hidden={inputMode !== 'file'}>
        <section className="workspace" aria-labelledby="input-title">
          <div className="section-heading">
            <div>
              <p className="step-label">STEP 1</p>
              <h2 id="input-title">文書を選択</h2>
            </div>
            <p>最大 {MAX_FILE_COUNT} ファイル / 1 ファイル 50 MiB</p>
          </div>

          <label
            className={`drop-zone ${isDragging ? 'is-dragging' : ''} ${isConverting ? 'is-disabled' : ''}`}
            onDragEnter={(event) => {
              event.preventDefault();
              if (!isConverting) setIsDragging(true);
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={(event) => {
              event.preventDefault();
              setIsDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setIsDragging(false);
              replaceSelection(Array.from(event.dataTransfer.files));
            }}
          >
            <input
              type="file"
              multiple
              disabled={isConverting}
              accept={SUPPORTED_EXTENSIONS.join(',')}
              onChange={(event) => {
                replaceSelection(Array.from(event.target.files ?? []));
                event.currentTarget.value = '';
              }}
            />
            <span className="drop-icon" aria-hidden="true">↓</span>
            <strong>ファイルを選択</strong>
            <span>ここにドロップすることもできます</span>
            <small>Word / PowerPoint / Excel / OpenDocument / RTF / EPUB / CSV / PDF / JSON</small>
          </label>
          <ul className="boundary-info" aria-label="利用上の注意">
            <li>
              <span className="boundary-info-icon" aria-hidden="true">🔒</span>
              <span>文書は外部に送信しません。結果はタブを閉じる前に保存してください。</span>
            </li>
            <li>
              <span className="boundary-info-icon" aria-hidden="true">🚫</span>
              <span>画像だけのPDFからは文字を読み取れません。</span>
            </li>
          </ul>
          <p className="selection-notice" role="alert">{selectionNotice}</p>

          {items.length > 0 && (
            <div className="queue-panel" aria-labelledby="queue-title">
              <div className="queue-heading">
                <h3 id="queue-title">処理キュー</h3>
                <span>{items.length} ファイル</span>
              </div>
              <ol className="file-list">
                {items.map((item) => (
                  <li key={item.id}>
                    <div className="file-order" aria-hidden="true">
                      {String(items.indexOf(item) + 1).padStart(2, '0')}
                    </div>
                    <div className="file-details">
                      <strong>{item.name}</strong>
                      <span>{formatBytes(item.size)}</span>
                      {item.errorCode && (
                        <p className="inline-error" role="alert">
                          {item.inspection?.json&&['initializationFailed','conversionFailed'].includes(item.errorCode)?'JSONの生成・構文検証を完了できませんでした。「変更」で設定を再確認して確定し、変換を開始してください。':conversionErrorMessage(item.errorCode)}
                        </p>
                      )}
                      {item.inspection && item.selection && (
                        <div
                          className={`selection-controls ${
                            item.options &&
                            (item.inspection.selectionKind === 'pages' ||
                              item.inspection.selectionKind === 'slides' ||
                              (item.inspection.explicitPageBreakCount ?? 0) > 0)
                              ? 'has-page-break-option'
                              : ''
                          }`}
                        >
                          <div className="selection-summary">
                            <span>
                              <strong>変換範囲</strong>
                              <small>{item.inspection.json?`JSON ${pointerLabel(item.options?.json?.pointer??'')} / ${item.options?.json?.style??'items'}`:selectionSummary(item.inspection, item.selection)}</small>
                            </span>
                            <button
                              type="button"
                              disabled={isConverting}
                              onClick={() => setDialogItemId(item.id)}
                            >
                              変更
                            </button>
                          </div>
                          {item.options &&
                            (item.inspection.selectionKind === 'pages' ||
                              item.inspection.selectionKind === 'slides' ||
                              (item.inspection.explicitPageBreakCount ?? 0) > 0) && (
                              <label className="option-row">
                                <input
                                  type="checkbox"
                                  checked={item.options.insertPageBreaks}
                                  disabled={isConverting}
                                  onChange={(event) => {
                                    const insertPageBreaks = event.target.checked;
                                    setItems((current) =>
                                      current.map((currentItem) =>
                                        currentItem.id === item.id
                                          ? {
                                              ...currentItem,
                                              options: { insertPageBreaks },
                                              settingsVersion:(currentItem.settingsVersion??0)+1,
                                              status: 'queued',
                                              result: undefined,
                                              errorCode: undefined,
                                            }
                                          : currentItem,
                                      ),
                                    );
                                  }}
                                />
                                <span>
                                  <strong>Markdownにページ区切りを挿入する</strong>
                                  <small>
                                    {item.inspection.selectionKind === 'document'
                                      ? 'Word文書の明示改ページを独立行の「---」として保持します'
                                      : 'ページ間に独立行の「---」を挿入します'}
                                  </small>
                                </span>
                              </label>
                            )}
                        </div>
                      )}
                    </div>
                    <span className={`status status-${item.status}`}>
                      {STATUS_LABELS[item.status]}
                    </span>
                  </li>
                ))}
              </ol>

              <div className="queue-actions">
                <button
                  type="button"
                  className="primary-button"
                  disabled={queuedCount === 0 || isConverting || isInspecting || Boolean(dialogItemId)||!pwa.canConvert}
                  onClick={startConversion}
                >
                  {isConverting ? '変換中…' : `${queuedCount} ファイルを変換`}
                </button>
                {isConverting && (
                  <button type="button" className="danger-button" onClick={cancelConversion}>
                    変換をキャンセル
                  </button>
                )}
                <button type="button" className="text-button" onClick={clearAll}>
                  すべてクリア
                </button>
              </div>
              {isConverting && (
                <p className="worker-note" role="status">
                  1ファイルずつ変換しています。
                </p>
              )}
            </div>
          )}
        </section>

        {resultItems.length > 0 && (
          <section className="results" aria-labelledby="results-title">
            <div className="section-heading">
              <div>
                <p className="step-label">STEP 2</p>
                <h2 id="results-title">結果を確認</h2>
              </div>
              <p className="result-handoff">
                <span aria-hidden="true">↗</span>
                個人情報を伏せるには、結果をコピーして local-pii-masker に貼り付けてください。
              </p>
            </div>
            <div className="result-list">
              {resultItems.map((item) => (
                <ResultCard
                  key={`${item.id}:${item.settingsVersion??0}`}
                  id={item.id}
                  fileName={item.name}
                  originalUpdatedAt={item.originalUpdatedAt}
                  result={item.result}
                />
              ))}
            </div>
          </section>
        )}
        </div>
        <div id="web-workspace" className="input-workspace" hidden={inputMode !== 'web'}>
          <WebPageInput onBusyChange={setWebBusy} />
        </div>
        <PwaStatus busy={isInspecting || isConverting || webBusy || Boolean(dialogItemId)} />
      </main>
      <footer className="app-footer">
        <a href="?page=about" target="_blank" rel="noopener noreferrer">
          <span aria-hidden="true">📖</span>
          <span className="app-footer-link-label">このアプリについて</span>
        </a>
        <a href="/licenses/index.html" target="_blank" rel="noopener noreferrer">
          <span aria-hidden="true">ⓘ</span>
          <span className="app-footer-link-label">ライセンス</span>
        </a>
      </footer>
      {inputMode === 'file' && dialogItem && dialogItem.inspection.json && dialogItem.file && <JsonSelectionDialog
        key={dialogItem.id} file={dialogItem.file} client={jsonClient()} settings={dialogItem.options?.json}
        onCancel={()=>setDialogItemId(undefined)}
        onConfirm={settings=>{setItems(current=>current.map(item=>item.id===dialogItem.id?{...item,settingsVersion:(item.settingsVersion??0)+1,options:{insertPageBreaks:false,json:settings},status:'queued',result:undefined,errorCode:undefined}:item));setDialogItemId(undefined);}}
      />}
      {inputMode === 'file' && dialogItem && !dialogItem.inspection.json && (
        <SelectionDialog
          key={dialogItem.id}
          fileName={dialogItem.name}
          inspection={dialogItem.inspection}
          selection={dialogItem.selection}
          onCancel={() => setDialogItemId(undefined)}
          onConfirm={(selection) => {
            setItems((current) =>
              current.map((item) =>
                item.id === dialogItem.id
                  ? {
                      ...item,
                      selection,
                      settingsVersion:(item.settingsVersion??0)+1,
                      status: 'queued',
                      result: undefined,
                      errorCode: undefined,
                    }
                  : item,
              ),
            );
            setDialogItemId(undefined);
          }}
        />
      )}
    </div>
  );
}
