const sourceLabels = {
  title: 'タイトル',
  source_url: '取得元URL',
  requested_url: '入力URL',
  canonical_url: '正規URL',
  author: '著者',
  published: '公開日',
  modified: '更新日',
  site_name: 'サイト名',
  domain: 'ドメイン',
  retrieved_at: '取得日時',
  description: '概要',
  language: '言語',
  schema_type: '記事種別',
} as const;

type SourceKey = keyof typeof sourceLabels;
export type WebSource = Partial<Record<SourceKey, string | string[]>>;

export function sourceEntries(source: WebSource) {
  return (Object.keys(sourceLabels) as SourceKey[]).flatMap<{ key: SourceKey; label: string; value: string | string[] }>((key) => {
    const value = source[key];
    if (typeof value === 'string' && value) return [{ key, label: sourceLabels[key], value }];
    if (key === 'author' && Array.isArray(value) && value.length && value.every((name) => typeof name === 'string')) {
      return [{ key, label: sourceLabels[key], value }];
    }
    return [];
  });
}

function quoteYaml(value: string): string {
  return JSON.stringify(value.replace(/[\uD800-\uDFFF]/gu, '\uFFFD')).replace(/[\u007f-\u009f\u2028\u2029\ufffe\uffff]/gu, (character) =>
    '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}

export function markdownWithWebSource(markdown: string, source: WebSource): string {
  const lines = sourceEntries(source).map(({ key, value }) =>
    Array.isArray(value)
      ? [`${key}:`, ...value.map((name) => `  - ${quoteYaml(name)}`)].join('\n')
      : `${key}: ${quoteYaml(value)}`,
  );
  return `---\n${lines.join('\n')}\n---\n\n${markdown}`;
}
