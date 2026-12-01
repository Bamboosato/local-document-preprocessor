import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// 機能: 出典付きコピー・保存。非機能: 外部サイト不要の固定応答を使う。
// データ: メタデータと本文の一致。UI: 初期オン、オフへの変更、狭い画面での操作。
test('Webページの出典情報を選んでコピーし、Markdown保存には常に含める', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 320, height: 800 });
  const markdown = '## 本文\n\n変換結果です。\n';
  await page.route('**/api/web-page', (route) => route.fulfill({ json: {
    title: '出典テスト',
    markdown,
    source: {
      title: '出典テスト',
      source_url: 'https://example.org/article',
      author: ['著者A', '著者B'],
      domain: 'example.org',
    },
  } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Webページ', exact: true }).click();
  await page.getByLabel('WebページURL').fill('https://example.org/article?ref=test');
  await page.getByRole('button', { name: 'Markdownに変換' }).click();

  const withSource = page.getByRole('checkbox', { name: '出典情報を含める' });
  const copy = page.getByRole('button', { name: 'Markdown をコピー' });
  await expect(withSource).toBeChecked();
  await page.getByText('出典情報', { exact: true }).click();
  await expect(page.getByText('https://example.org/article', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await copy.click();
  const readClipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const expected = '---\ntitle: "出典テスト"\nsource_url: "https://example.org/article"\n' +
    'author:\n  - "著者A"\n  - "著者B"\ndomain: "example.org"\n---\n\n' + markdown;
  await expect.poll(readClipboard).toBe(expected);

  await withSource.uncheck();
  await copy.click();
  await expect.poll(readClipboard).toBe(markdown);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Markdown をダウンロード' }).click();
  expect(await readFile(await (await download).path(), 'utf8')).toBe(expected);

  await page.getByRole('tab', { name: 'plain text' }).click();
  await expect(withSource).toBeHidden();
});
