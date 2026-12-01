import { describe, expect, it } from 'vitest';
import { markdownWithWebSource } from './sourceMetadata';

// 機能: frontmatter と本文を連結する。非機能: 出力を壊す制御文字をエスケープする。
// データ: 欠損、複数著者、区切り文字。UI: コピーとダウンロードが同じ形式を使う。
describe('web source frontmatter', () => {
  it('quotes metadata and preserves Markdown bytes after the header', () => {
    const body = '## 本文\n\n内容\n';
    const output = markdownWithWebSource(body, {
      title: '"引用"\n---\u2028',
      source_url: 'https://example.com/article',
      author: ['山田 花子', 'A: B'],
      published: undefined,
    });
    expect(output).toBe(
      '---\ntitle: "\\"引用\\"\\n---\\u2028"\nsource_url: "https://example.com/article"\n' +
      'author:\n  - "山田 花子"\n  - "A: B"\n---\n\n' + body,
    );
  });
});
