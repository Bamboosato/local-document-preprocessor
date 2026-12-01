const articleTypes = new Set([
  'Article', 'NewsArticle', 'BlogPosting', 'TechArticle', 'ScholarlyArticle',
  'Report', 'AnalysisNewsArticle', 'OpinionNewsArticle', 'ReportageNewsArticle',
  'ReviewNewsArticle', 'MedicalScholarlyArticle', 'SocialMediaPosting', 'LiveBlogPosting',
]);

function text(value, limit = 300) {
  return typeof value === 'string' ? value.trim().slice(0, limit) || undefined : undefined;
}

function pageUrl(value, base) {
  const url = value && value.length <= 4096 ? URL.parse(value, base) : null;
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) return undefined;
  url.hash = '';
  return url;
}

function exportUrl(url, includeQuery) {
  const copy = new URL(url);
  if (!includeQuery) copy.search = '';
  return copy.href;
}

function date(value) {
  const candidate = text(value);
  const match = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/u.exec(candidate ?? '');
  if (!match) return undefined;
  const day = new Date(match[1]);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== match[1]) return undefined;
  return Number.isFinite(Date.parse(candidate)) ? candidate : undefined;
}

function selectArticle(schema, finalUrl, canonicalUrl, title) {
  const candidates = [schema].flat(2).flatMap((item) =>
    Array.isArray(item?.['@graph']) ? item['@graph'] : [item],
  ).flatMap((item) => {
    const types = [item?.['@type']].flat().map((type) =>
      text(type)?.replace(/^https?:\/\/schema\.org\//u, ''),
    ).filter((type) => articleTypes.has(type));
    if (!types.length) return [];
    const declaredUrl = item.url ?? item.mainEntityOfPage?.['@id'] ?? item.mainEntityOfPage;
    const url = pageUrl(text(declaredUrl, 4096), finalUrl);
    const headline = text(item.headline ?? item.name, 160);
    const matchesUrl = url && [finalUrl.href, canonicalUrl?.href].includes(url.href);
    const matchesTitle = headline && headline === title;
    return [{ item, type: types.find((type) => type !== 'Article') ?? types[0], matchesUrl, matchesTitle, url, headline }];
  });
  const urlMatches = candidates.filter((entry) => entry.matchesUrl);
  if (urlMatches.length === 1) return urlMatches[0];
  const titleMatches = (urlMatches.length ? urlMatches : candidates).filter((entry) => entry.matchesTitle);
  if (titleMatches.length === 1) return titleMatches[0];
  if (candidates.length === 1 && !candidates[0].url && !candidates[0].headline) return candidates[0];
  return undefined;
}

export function buildWebSource(result, { title, requestedUrl, finalUrl, canonical, modified, includeQuery, retrievedAt }) {
  const canonicalUrl = pageUrl(canonical, finalUrl);
  const sourceUrl = exportUrl(finalUrl, includeQuery);
  const inputUrl = exportUrl(requestedUrl, includeQuery);
  const canonicalHref = canonicalUrl && exportUrl(canonicalUrl, includeQuery);
  const article = selectArticle(result.schemaOrgData, finalUrl, canonicalUrl, title);
  const hasSchema = Array.isArray(result.schemaOrgData) ? result.schemaOrgData.length > 0 : Boolean(result.schemaOrgData);
  // Defuddle's generic metadata may pick values from a different JSON-LD entity.
  const meta = (...names) => result.metaTags?.find((tag) =>
    names.includes(tag.property ?? tag.name) && text(tag.content),
  )?.content;
  const authors = [...new Set([article?.item.author].flat().map((author) =>
    text(typeof author === 'string' ? author : author?.name),
  ).filter(Boolean))].slice(0, 20);
  if (!authors.length) {
    const author = text(meta('author') ?? (!hasSchema ? result.author : undefined));
    if (author) authors.push(author);
  }
  return {
    title,
    source_url: sourceUrl,
    requested_url: inputUrl !== sourceUrl ? inputUrl : undefined,
    canonical_url: canonicalHref !== sourceUrl ? canonicalHref : undefined,
    author: authors.length ? authors : undefined,
    published: date(article?.item.datePublished) ?? date(meta('article:published_time')) ?? (!hasSchema ? date(result.published) : undefined),
    modified: date(article?.item.dateModified) ?? date(modified),
    site_name: text(result.site),
    domain: finalUrl.hostname,
    retrieved_at: retrievedAt,
    description: text(result.description, 600),
    language: text(result.language, 40),
    schema_type: article?.type,
  };
}
