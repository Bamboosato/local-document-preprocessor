# local-document-preprocessor

ファイルや公開Webページから Markdown / plain text を抽出する React アプリです。ファイル変換はブラウザ内で行い、Webページ取込は同一オリジンの取得APIを使用します。

## 重要な制約

- 「ファイル」で選択した原本と変換結果は外部に送りません。「Webページ」では入力したURLをLDPの取得APIに送信します。
- 文書、変換結果、履歴、設定をアプリのストレージへ保存しません。再読み込み／タブ終了で結果は失われます。PWA の静的アプリ資産だけはキャッシュします。利用者が明示的にコピー／ダウンロードした出力は受け渡し先に残ります。
- OCR は使用しません。画像のみ／スキャン PDF は非対応です。
- PII 検出・マスキングは行いません。`local-pii-masker` へは plain text を手動でコピーまたはダウンロードして渡します。
- anydoc の成功を「欠落なし」とみなしません。PDF は PDFium の独立抽出と比較し、文字異常時のフォールバックは客観的な改善を確認できた場合だけ採用します。すべての結果で原本照合が必要です。`partial` は警告付きで出力可能、`failed` はプレビュー・コピー・ダウンロードを停止します。

## 対応形式

Word、PowerPoint、Excel、OpenDocument、RTF、EPUB、CSV、機械可読テキストを含む PDF。PR #19〜#22でJSON接続・対象ツリー・状態回復とPWA世代固定をmainへ取り込みました。検証ブランチでは[配布条件とライセンス](docs/distribution-license-review.md)を照合しています。[要件定義](docs/requirements.md)と[現行残件](docs/json-current-backlog.md)を参照してください。今回の新変更のmain取り込み・デプロイは行いません。

入力受付形式と実ファイル検証済み範囲は異なります。未検証形式は [検証記録](docs/validation-report.md) を参照してください。

| 入力 | 範囲選択 | Markdown のページ区切り |
| --- | --- | --- |
| `.pdf` | 連続ページ範囲 | 既定オン、選択 N ページの間に N-1 件の独立行 `---` |
| `.pptx`, `.pptm`, `.ppsx`, `.ppsm` | 連続スライド範囲 | 既定オン、選択 N スライドの間に N-1 件の独立行 `---` |
| `.xlsx`, `.xlsm` | 1 件以上のシート（非表示状態も表示） | ページ区切り設定なし |
| `.docx` | 文書全体 | 本文の明示 `w:br type="page"` を検出した場合だけ設定を表示し、既定オン |
| `.json`（接続検証中） | 全体または単一object/array。兄弟50件ページと最大300行の仮想ツリー | 項目表/一覧表/Mermaid。大きなプレビューは抜粋、コピー/DLは全量。実機・配布条件は残件 |
| その他の受付形式 | 文書全体 | ページ境界を推測しない |

DOCX の自動改ページ、`w:pageBreakBefore`、セクション区切りは推測しません。plain text にはページ区切りの `---` を残しません。範囲・区切り設定はファイルごとに保持し、変更すると旧結果を破棄します。

一次変換エンジンは `@firecrawl/anydoc-wasm@0.1.7` です。PDF の独立比較に `@embedpdf/pdfium@2.14.4` を使用します。両 WASM は Web Worker 内で遅延初期化します。anydoc は初回変換時、PDFium は PDF の構造確認時から使用します。キャンセル時は Worker を破棄して再生成します。

## 使い方と出力

1. ファイル選択またはドロップで最大 20 ファイル（各 50 MiB 以下）を選びます。再選択は現在のキューと結果を置き換えます。21 件以上は先頭 20 件だけを受け付け、超過分を通知します。
2. 構造確認後、単一ファイルでは範囲ダイアログが開きます。複数ファイルは各項目の「変更」から設定します。全項目の構造確認が終了してから変換を開始できます。
3. 選択順に逐次変換し、警告を確認して Markdown / plain text をプレビュー、コピー、UTF-8 ダウンロードします。Markdown の単一改行を表示し、表は表示枠内で横スクロールします。外部画像は取得せず、外部リンク要素と raw HTML は生成しません。
4. キャンセルは実行中と待機中だけをキャンセルし、完了済み結果を保持します。再変換には「変更」で範囲を再確定する、区切り設定を変更する、またはファイルを再選択します。「すべてクリア」で文書と結果の参照を破棄します。

ファイル由来の Markdown のダウンロードだけに、次の YAML frontmatter を付与します。`title` は拡張子を含む元ファイル名、`originalUpdatedAt` は元 `File.lastModified` の UTC ISO 8601 値です。コピー、プレビュー、plain text ダウンロードには付与しません。

```yaml
---
title: "source.pdf"
originalUpdatedAt: "2026-08-14T00:00:00.000Z"
---
```

PDF の `partial` には、改善確認済み PDFium フォールバック、Type0 / ToUnicode 欠落リスク、テキストなしページの混在、独立比較不能（一次出力が非空で文字異常・構造リスクがない場合）があります。非 PDF の文字異常も警告付き `partial` です。詳細は [品質判定要件](docs/requirements.md#4-欠落防止と品質通知) を参照してください。

### Webページから抽出

「Webページ」を選び、公開HTTPSページのURLを入力して「Markdownに変換」を押します。Defuddleが抽出した本文を既存の結果カードから確認、コピー、ダウンロードできます。入力方法を切り替えても、それぞれの入力と結果はタブを閉じるまで保持されます。

WebページのMarkdownダウンロードには、出典URL・タイトル・取得日時などをYAML frontmatterとして保存します。著者や公開日などは取得できた項目を記録します。「出典情報」を開くと内容を確認できます。Markdownをコピーするときは「出典情報を含める」をオフにすると本文だけをコピーできます。出典URLのクエリ文字列は既定で省略し、必要なときは変換前に「出典URLの保存設定」で含められます。

初版は公開IPv4で取得できるHTMLページ（1 MiBまで）に対応します。ログインやJavaScript実行が必要なページは対象外です。Webページ機能はローカル開発サーバー（`npm run dev`）またはVercelのNode.js取得APIとネット接続が必要です。

## PWA と静的配布

production build は全静的配布物のサイズ/SHA-256と世代IDを生成し、ロード後に `/sw.js` を登録します。HTML、JS/CSS/Worker/両WASM/図の遅延資産、manifest、アイコン、ライセンス原文等を約24MB事前取得し、検証後だけ同じ世代のキャッシュを準備済みにします。JSONだけの利用でもPWA準備の取得は行います。文書・結果・設定は保存しません。

更新は旧タブ/PWAの終了まで待機し、結果を自動で消す再読込・強制切替はしません。初回の未制御ページはオンライン利用を続けられますが、このタブでオフライン利用するには案内に従って入力・結果を保存後に再読込します。保存拒否/容量不足/資産欠落では再取得を案内し、HTML欠落時にも更新を確認できる復旧画面を返します。二世代分の容量が必要です。実インストール・復帰・実容量はユーザー別途、macOS/iOSは対象外です。[設計](docs/adr/0005-pwa-generation-cache.md)を参照してください。

`dist/` を HTTPS（開発時は localhost）のオリジン直下で配信してください。現行の Service Worker、manifest、アイコン URL は `/` 固定のため、Vite `base` の変更だけでサブパス配信には対応できません。詳しくは [アーキテクチャ](docs/architecture.md#静的配布) を参照してください。

## 開発

```powershell
npm ci
npm run dev
```

検証:

```powershell
npm run check
npm run test:security
npm run audit:security
npm run check:docs
npm run fixtures:pdf
npx playwright install chromium
npm run test:e2e -- --grep 'PWA|\[page-break\]'
```

`check` は単体/Component、SWの故障境界テスト、production build（ライセンス/世代manifest同梱）、`check:dist` を順に実行します。単体ファイルとE2Eは1 workerで直列実行します。PWA対象は `npm run test:e2e -- tests/e2e/pwa.spec.ts tests/e2e/pwa-generation.spec.js`、全回帰は `npm run test:e2e` です。

Playwright は production preview を起動しますが、既存サーバーを再利用する設定です。最新成果物を確認するときは別ポートを `$env:PLAYWRIGHT_PORT = '4187'` のように指定するか既存サーバーを停止してください。Edge、macOS Safari、iPhone Safari は未検証の実機ゲートです。

### GitHub Actions

`CI / Verify` は main への PR / push と手動実行で、Node.js 24 / Ubuntu 上の `npm ci`、監査ポリシーテスト、本番・全依存の脆弱性監査、Unit / 型 / build / 成果物検査を実行します。脆弱性は深刻度にかかわらず1件でも失敗、取得不能・不正応答も失敗とし、例外はありません。毎週月曜06:00 JST（日曜21:00 UTC）には監査とポリシーテストだけを実行します。Dependabotレポートの収集予定（月曜07:17 JST）より前に設定していますが、GitHub Actionsの定期実行は遅延する場合があります。

E2E は文書だけなら未実施、PWA / UI / 品質変更なら対象ケース、依存・共通処理・CIや未分類の変更なら影響範囲が広いため全件を選び、常に1 workerで直列実行します。手動実行は主要な変換・プライバシーケースが既定で、`full_e2e` を明示すると全件です。監査JSONと合成fixtureの失敗証跡は7日保持し、実施・未実施範囲をジョブsummaryへ記録します。詳細は [CI導入仕様](docs/ci-configuration-proposal.md) と [導入検証](docs/ci-validation-report.md) を参照してください。

## ドキュメント

- [開発・テスト設計ルール](AGENTS.md)
- [要件定義](docs/requirements.md)
- [WindowsでのローカルMCPの初回登録・添付とプロジェクト文書の変換・MKBへの保存](tools/local-mcp/README.md)
- [ローカルエージェントによるLDPのMarkdown変換とMKB保存の要件・UI仕様・基本設計](docs/local-mcp-spec.md)
- [JSON入力追加 要件定義 v0.2（段階的接続検証中）](docs/local-document-preprocessor-json-requirements-v0.2.md)
- [JSON入力追加 画面設計 v0.2（全UI受入は未完）](docs/local-document-preprocessor-json-screen-design-v0.2.md)
- [JSON入力追加 Codex向け作業指示書](docs/json-input-codex-instructions.md)
- [ADR-0001](docs/adr/0001-browser-only-anydoc-wasm.md)
- [ADR-0002](docs/adr/0002-pdf-objective-text-verification.md)
- [ADR-0003: ページ区切り](docs/adr/0003-deterministic-page-break-markers.md)
- [ADR-0004: PWA 静的資産キャッシュ](docs/adr/0004-pwa-static-asset-cache.md)
- [アーキテクチャ](docs/architecture.md)
- [テスト戦略](docs/test-strategy.md)
- [実装計画](docs/implementation-plan.md)
- [MVP 検証結果（過去の記録）](docs/validation-report.md)
- [実装・文書整合性監査](docs/documentation-audit.md)

## ライセンスと公式仕様

anydoc、`@embedpdf/pdfium` の JS wrapper、fflate、pdf-lib は MIT License です。同梱 PDFium WASM は Apache-2.0 です。
production build には `dist/licenses/` として本番npm依存の原文を同梱し、画面の「第三者ライセンス」から別タブで閲覧できます。製品のJSON図では互換性を検証したMermaid v13の基本モジュール・flowchartのみを利用し、ELK・HTMLラベル・数式プラグインは同梱しません。移行内容と検証範囲は[Mermaid v13移行記録](docs/mermaid-v13-migration.md)を参照してください。WASMの内包物や対応ソースを含む配布条件の調査状況は[照合報告](docs/distribution-license-review.md)を参照してください。

- [firecrawl/anydoc](https://github.com/firecrawl/anydoc)
- [WASM API](https://github.com/firecrawl/anydoc/blob/main/wasm/README.md)
- [EmbedPDF PDFium](https://www.npmjs.com/package/@embedpdf/pdfium)
