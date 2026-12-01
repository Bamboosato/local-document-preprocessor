import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ConversionResult } from '../converter/contracts';
import { markdownToPlainText } from '../plainText/markdownToPlainText';
import type { WebSource } from '../web/sourceMetadata';
import { ResultCard } from './ResultCard';

const errors: Record<string, string> = {
  invalidUrl: '公開ページの HTTPS URL を入力してください。',
  unsupportedPage: 'HTMLページを取得できませんでした。URLと公開状態を確認してください。',
  emptyPage: 'ページは取得できましたが、本文を抽出できませんでした。',
  pageTooLarge: 'ページのサイズが上限を超えています。',
  timeout: 'ページ取得がタイムアウトしました。時間をおいて再試行してください。',
  fetchFailed: 'ページを取得できませんでした。URLやネット接続を確認してください。',
};

interface WebResult {
  title: string;
  conversion: ConversionResult;
  source?: WebSource;
}

export function WebPageInput({ onBusyChange }: { onBusyChange: (busy: boolean) => void }) {
  const [url, setUrl] = useState('');
  const [includeQuery, setIncludeQuery] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<WebResult>();
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => () => requestRef.current?.abort(), []);

  async function convert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestRef.current) return;
    setError('');
    setResult(undefined);

    const pageUrl = URL.parse(url.trim());
    if (!pageUrl || pageUrl.protocol !== 'https:' || pageUrl.username || pageUrl.password) {
      setError(errors.invalidUrl);
      return;
    }
    pageUrl.hash = '';
    const controller = new AbortController();
    requestRef.current = controller;
    setBusy(true);
    onBusyChange(true);
    try {
      const response = await fetch('/api/web-page', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: pageUrl.href, ...(includeQuery && { includeQuery }) }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(Object.hasOwn(errors, payload?.error) ? errors[payload.error] : errors.fetchFailed);
        return;
      }
      if (typeof payload?.title !== 'string' || typeof payload?.markdown !== 'string' || !payload.markdown.trim()) {
        throw new Error('Invalid extraction result');
      }
      const plainText = markdownToPlainText(payload.markdown);
      setResult({
        title: payload.title,
        source: typeof payload.source?.source_url === 'string' ? payload.source : undefined,
        conversion: {
          markdown: payload.markdown,
          plainText,
          detectedFormat: 'Webページ',
          quality: {
            reviewRequired: true,
            disposition: 'success',
            safeToExport: true,
            extractionSource: 'defuddle',
            outputCharacterCount: Array.from(plainText.replace(/\s/gu, '')).length,
            issues: [{
              code: 'sourceComparisonRequired',
              severity: 'warning',
              message: '本文の欠落や表・コードの崩れがないか、元のページと照合してください。',
            }],
          },
        },
      });
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof DOMException && cause.name === 'TimeoutError' ? errors.timeout : errors.fetchFailed);
      }
    } finally {
      requestRef.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        onBusyChange(false);
      }
    }
  }

  return (
    <>
      <section className="workspace" aria-labelledby="web-page-title">
        <div className="section-heading">
          <h2 id="web-page-title">Webページから抽出</h2>
        </div>
        <form className="web-page-form" onSubmit={convert}>
          <label htmlFor="web-page-url">WebページURL</label>
          <input
            id="web-page-url"
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://example.com/article"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            maxLength={4096}
            disabled={busy}
            aria-describedby="web-page-privacy"
            required
          />
          <p id="web-page-privacy">
            ログイン不要の公開HTTPSページが対象です。入力したURLはページ取得のためLDPのサーバーに送信されます。
          </p>
          <details>
            <summary>出典URLの保存設定</summary>
            <label className="source-checkbox">
              <input type="checkbox" checked={includeQuery} disabled={busy} onChange={(event) => setIncludeQuery(event.target.checked)} />
              出典URLにクエリ文字列を含める
            </label>
          </details>
          <button className="primary-button" type="submit" disabled={busy}>Markdownに変換</button>
          {busy && <p role="status">ページを取得して本文を抽出しています。</p>}
          {error && <p className="selection-notice" role="alert">{error}</p>}
        </form>
      </section>
      {result && (
        <section className="results" aria-labelledby="web-results-title">
          <div className="section-heading"><h2 id="web-results-title">結果を確認</h2></div>
          <ResultCard id="web-page" fileName={result.title} result={result.conversion} webSource={result.source} />
        </section>
      )}
    </>
  );
}
