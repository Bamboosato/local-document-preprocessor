import { test } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';

// Actual handler and parser, with synthetic HTTPS bytes only (no external network).
// Extraction/metadata, malformed markup, transport encoding, bounded traversal and errors.
const prose = 'Synthetic article prose of sufficient length for article selection. The test confirms that visible text is retained and does not fetch external assets.';
const cases = [
  {name:'UTF-8, metadata, relative link and decoded characters', html:`<html lang="ja"><head><meta charset="utf-8"><title>日本語テスト</title><link rel="canonical" href="/canonical?ref=x"><script type="application/ld+json">{"@type":"Article","headline":"日本語テスト","author":{"name":"合成著者"}}</script></head><body><nav>SKIPNAV</nav><article><h1>日本語テスト</h1><p>${prose} 日本語の本文と <a href="/target">対象リンク</a> &amp; &#x65E5;。</p><p>${prose}</p><script>SKIPSCRIPT</script></article></body></html>`, check(result){assert.equal(result.title,'日本語テスト'); assert.match(result.markdown,/日本語の本文と.*\[対象リンク\]\(https:\/\/example\.com\/target\).*& 日/); assert.doesNotMatch(result.markdown,/SKIPNAV|SKIPSCRIPT/); assert.equal(result.source.canonical_url,'https://example.com/canonical');assert.deepEqual(result.source.author,['合成著者']);}},
  {name:'malformed nesting and inline emphasis', html:`<html><head><title>Broken markup</title></head><body><article><h1>Broken markup</h1><p>${prose} <strong>bold text</strong> <a href="sub">target</a><p>${prose}<span><em>retained emphasis</em></span> &#65;.`,check(result){assert.match(result.markdown,/\*\*bold text\*\*/);assert.match(result.markdown,/\[target\]\(https:\/\/example\.com\/sub\)/);assert.match(result.markdown,/\*retained emphasis\*.* A\./);}},
  {name:'Windows-1252 transport charset', charset:'windows-1252',html:`<html><head><title>Café résumé</title></head><body><article><h1>Café résumé</h1><p>${prose} Café résumé, naïve.</p><p>${prose}</p></article></body></html>`,check(result){assert.match(result.markdown,/Café résumé, naïve\./);assert.doesNotMatch(result.markdown,/\uFFFD/);}},
  {name:'bounded deep and wide article traversal',html:`<html><head><title>Traversal control</title></head><body><article><h1>Traversal control</h1><p>${prose}${'<span>'.repeat(40)}DEEPMARKER${'</span>'.repeat(40)}.</p><p>${Array.from({length:80},(_,i)=>`<span> WIDE${i}END </span>`).join('')}${prose}</p></article></body></html>`,check(result){assert.match(result.markdown,/DEEPMARKER/);for(let i=0;i<80;i++)assert.match(result.markdown,new RegExp(`WIDE${i}END`));}},
  {name:'query opt-in and metadata',includeQuery:true,html:`<html><head><title>Query control</title><link rel="canonical" href="/canonical?ref=1"></head><body><article><p>${prose} QUERYMARKER</p><p>${prose}</p></article></body></html>`,check(result){assert.match(result.markdown,/QUERYMARKER/);assert.equal(result.source.source_url,'https://example.com/article?tracking=x');assert.equal(result.source.canonical_url,'https://example.com/canonical?ref=1');}},
  {name:'empty extracted content',html:'<html><head><title>empty</title></head><body><script>ignored</script></body></html>',status:422,error:'emptyPage'},
  {name:'unsupported content type',html:prose,contentType:'application/json',status:422,error:'unsupportedPage'},
  {name:'input byte boundary exceeded',html:'x'.repeat(1024*1024+1),status:413,error:'pageTooLarge'},
];

test('real web extraction handler synthetic controls', async t=>{
  const original=https.request;let current;
  https.request=(_url,_options,callback)=>{
    const request=new EventEmitter();request.end=()=>{
      const response=Readable.from([Buffer.from(current.html,current.charset?'latin1':'utf8')]);
      response.statusCode=200;response.headers={'content-type':current.contentType||`text/html; charset=${current.charset||'utf-8'}`};callback(response);
    };return request;
  };syncBuiltinESMExports();
  try{
    const {default:handler}=await import('../server/web-page.mjs');
    for(const fixture of cases)await t.test(fixture.name,async()=>{
      current=fixture;const response=new EventEmitter(),headers={};let result;
      response.setHeader=(k,v)=>{headers[k]=v;};response.end=body=>{result=JSON.parse(body);};
      await handler({method:'POST',headers:{'content-type':'application/json'},body:{url:'https://example.com/article?tracking=x',includeQuery:!!fixture.includeQuery}},response);
      assert.equal(headers['Cache-Control'],'no-store');assert.equal(response.statusCode,fixture.status||200);
      if(fixture.error)assert.deepEqual(result,{error:fixture.error});else{fixture.check(result);if(!fixture.includeQuery)assert.equal(result.source.source_url,'https://example.com/article');}
    });
  }finally{https.request=original;syncBuiltinESMExports();}
});
