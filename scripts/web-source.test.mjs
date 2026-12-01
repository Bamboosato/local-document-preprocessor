import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildWebSource } from '../server/web-source.mjs';

// 機能: URLと記事の出典を取得する。非機能: クエリ文字列は既定で省く。
// データ: リダイレクト、複数記事、無効日付。UI: 選択した場合だけクエリを保存する。
const options = {
  title: '対象記事',
  requestedUrl: new URL('https://example.com/go?tracking=abc'),
  finalUrl: new URL('https://www.example.com/article?id=1'),
  canonical: '/canonical?ref=abc',
  retrievedAt: '2026-12-01T00:00:00.000Z',
};

test('selects the matching article and excludes queries unless requested', () => {
  const result = {
    schemaOrgData: [{ '@graph': [
      { '@type': 'Organization', name: 'Example' },
      { '@type': 'Article', headline: '別の記事', author: '別人' },
      {
        '@type': ['Article', 'NewsArticle'],
        url: options.finalUrl.href,
        headline: '対象記事',
        author: [{ name: '著者A' }, { name: '著者B' }, '著者A'],
        datePublished: '2026-11-30',
        dateModified: '2026-02-30',
      },
    ] }],
  };
  const source = buildWebSource(result, options);
  assert.equal(source.source_url, 'https://www.example.com/article');
  assert.equal(source.requested_url, 'https://example.com/go');
  assert.equal(source.canonical_url, 'https://www.example.com/canonical');
  assert.equal(source.domain, 'www.example.com');
  assert.deepEqual(source.author, ['著者A', '著者B']);
  assert.equal(source.schema_type, 'NewsArticle');
  assert.equal(source.published, '2026-11-30');
  assert.equal(source.modified, undefined);
  assert.equal(buildWebSource(result, { ...options, includeQuery: true }).source_url, options.finalUrl.href);
});

test('omits ambiguous schema values and invalid or duplicate URLs', () => {
  const result = {
    author: '無関係な著者',
    published: '2026-11-30',
    schemaOrgData: [{ '@type': 'Article', headline: '無関係な記事' }],
  };
  const source = buildWebSource(result, { ...options, requestedUrl: options.finalUrl, canonical: 'javascript:void(0)' });
  assert.equal(source.author, undefined);
  assert.equal(source.published, undefined);
  assert.equal(source.schema_type, undefined);
  assert.equal(source.requested_url, undefined);
  assert.equal(source.canonical_url, undefined);
});
