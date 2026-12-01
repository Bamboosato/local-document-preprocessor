import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import sniffEncoding from 'html-encoding-sniffer';
import { Defuddle } from 'defuddle/node';
import { parseHTML } from 'linkedom';
import { buildWebSource } from './web-source.mjs';

const maxUrlLength = 4096;
const maxPageBytes = 1024 * 1024;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

class PageError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

function publicUrl(value, base) {
  const url = typeof value === 'string' && value.length <= maxUrlLength
    ? URL.parse(value, base)
    : null;
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password ||
      isIP(url.hostname) || url.hostname.startsWith('[') ||
      !url.hostname.replace(/\.$/u, '').includes('.')) {
    throw new PageError(400, 'invalidUrl');
  }
  url.hash = '';
  return url;
}

function isPublicAddress(address) {
  const ip = ipaddr.parse(address);
  // Restrict the initial release to public IPv4. Reject provider platform addresses too.
  return ip.kind() === 'ipv4' && ip.range() === 'unicast' && address !== '168.63.129.16';
}

function requestPage(url, signal) {
  return new Promise((resolve, reject) => {
    const req = request(url, {
      agent: false,
      autoSelectFamily: false,
      family: 4,
      signal,
      headers: { accept: 'text/html', 'accept-encoding': 'identity' },
      // Supply the validated address to the socket while retaining the original TLS hostname.
      lookup(hostname, _options, callback) {
        lookup(hostname, { family: 4, all: true }).then((addresses) => {
          const address = addresses[0]?.address;
          if (!address || addresses.some((entry) => !isPublicAddress(entry.address))) {
            throw new PageError(400, 'invalidUrl');
          }
          callback(null, address, 4);
        }).catch(callback);
      },
    }, async (response) => {
      try {
        if (redirectStatuses.has(response.statusCode) && response.headers.location) {
          resolve({ location: response.headers.location });
          return;
        }
        const contentType = response.headers['content-type'];
        if (response.statusCode !== 200 || !/^text\/html(?:\s*;|$)/iu.test(contentType ?? '') ||
            (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) {
          throw new PageError(422, 'unsupportedPage');
        }

        const chunks = [];
        let bytes = 0;
        for await (const chunk of response) {
          bytes += chunk.length;
          if (bytes > maxPageBytes) throw new PageError(413, 'pageTooLarge');
          chunks.push(chunk);
        }
        resolve({ contentType, html: Buffer.concat(chunks, bytes) });
      } catch (error) {
        reject(error);
      } finally {
        response.destroy();
      }
    });
    req.on('error', reject);
    req.end();
  });
}

async function extractPage(requestedUrl, signal, includeQuery) {
  let url = requestedUrl;
  for (let hop = 0; hop <= 3; hop += 1) {
    const page = await requestPage(url, signal);
    if (page.location) {
      url = publicUrl(page.location, url);
      continue;
    }
    const retrievedAt = new Date().toISOString();
    const charset = /;\s*charset\s*=\s*["']?([^;"'\s]+)/iu.exec(page.contentType)?.[1];
    const encoding = sniffEncoding(page.html, { transportLayerEncodingLabel: charset, defaultEncoding: 'UTF-8' });
    const html = new TextDecoder(encoding).decode(page.html);
    // Use the ESM entrypoint rather than Defuddle's CommonJS HTML-string adapter.
    const { document } = parseHTML(html);
    document.styleSheets ??= [];
    document.defaultView.getComputedStyle ??= () => ({ display: '' });
    document.URL = url.href;
    const canonical = document.querySelector('head link[rel~="canonical" i]')?.getAttribute('href')?.trim();
    const modified = document.querySelector('head meta[property="article:modified_time"]')?.getAttribute('content');
    const result = await Defuddle(document, url.href, {
      markdown: true,
      removeImages: true,
      useAsync: false,
      fetch: async () => { throw new Error('Extractor network access is disabled'); },
    });
    const markdown = result.content.trim();
    if (!markdown) throw new PageError(422, 'emptyPage');
    if (Buffer.byteLength(markdown) > maxPageBytes) throw new PageError(413, 'pageTooLarge');
    const title = result.title?.trim().slice(0, 160) || url.hostname;
    const source = buildWebSource(result, { title, requestedUrl, finalUrl: url, canonical, modified, includeQuery, retrievedAt });
    return { title, markdown, source };
  }
  throw new PageError(422, 'unsupportedPage');
}

async function readInput(req) {
  if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] ?? '')) {
    throw new PageError(400, 'invalidUrl');
  }
  // Vercel may supply a pre-parsed body. Vite forwards the request stream.
  if (req.body !== undefined) return req.body;
  let body = '';
  for await (const chunk of req) {
    body += chunk.toString('utf8');
    if (body.length > maxUrlLength * 6 + 64) throw new PageError(400, 'invalidUrl');
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new PageError(400, 'invalidUrl');
  }
}

export default async function webPage(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const send = (status, body) => {
    res.statusCode = status;
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    send(405, { error: 'invalidRequest' });
    return;
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once('close', abort);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
  try {
    const input = await readInput(req);
    const url = publicUrl(input?.url);
    send(200, await extractPage(url, signal, input.includeQuery === true));
  } catch (error) {
    if (res.destroyed) return;
    if (error instanceof PageError) send(error.status, { error: error.message });
    else if (signal.aborted) send(504, { error: 'timeout' });
    else send(502, { error: 'fetchFailed' });
  } finally {
    res.off('close', abort);
  }
}
