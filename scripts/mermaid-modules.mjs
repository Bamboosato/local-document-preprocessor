import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const root=new URL('../',import.meta.url);
const version='13.0.0';
const expected=['@mermaid-js/core','@mermaid-js/diagram-flowchart','@mermaid-js/mermaid-base','@mermaid-js/shared'];
const forbidden=/(?:^|\/)node_modules\/(?:@mermaid-js\/(?:tiny|mermaid-max|layout-elk|plugin-html-labels|plugin-math)|elkjs|mermaid|dompurify)(?:$|\/)/;
export async function verifyMermaidModules(project=root){
  const pkg=JSON.parse(await readFile(new URL('package.json',project)));
  const lock=JSON.parse(await readFile(new URL('package-lock.json',project)));
  assert.equal(pkg.dependencies['@mermaid-js/mermaid-base'],version);
  assert.equal(pkg.dependencies['@mermaid-js/diagram-flowchart'],version);
  assert.ok(!Object.keys(lock.packages).some(path=>forbidden.test(path)),'Legacy or optional Mermaid dependency remains');
  const keys=Object.keys(lock.packages).filter(path=>/(?:^|\/)node_modules\/@mermaid-js\//.test(path));
  assert.deepEqual(keys.map(path=>path.slice('node_modules/'.length)).sort(),expected);
  return Promise.all(expected.map(async name=>{
    const path='node_modules/'+name,meta=lock.packages[path];
    const installed=JSON.parse(await readFile(new URL(path+'/package.json',project)));
    assert.equal(installed.name,name);assert.equal(installed.version,version);assert.equal(meta.version,version);
    assert.ok(meta.integrity?.startsWith('sha512-')&&meta.resolved?.startsWith('https://registry.npmjs.org/'),'Mermaid package provenance missing');
    assert.equal(installed.license,'MIT');
    assert.ok((await readFile(new URL(path+'/LICENSE',project),'utf8')).includes('Permission is hereby granted'));
    if(name==='@mermaid-js/core')assert.match(await readFile(new URL(path+'/THIRD_PARTY_NOTICES',project),'utf8'),/sanitize-url[\s\S]*mermaid-ascii/);
    return {name,version,integrity:meta.integrity,tarball:meta.resolved};
  }));
}
export async function verifyMermaidDistribution(directory){
  const assets=new URL('assets/',directory);
  const files=await readdir(assets);
  assert.ok(!files.some(name=>/mermaid[.~-]tiny|mermaid\.core|^elk[-.]|flowDiagram-/i.test(name)),'Legacy Mermaid runtime asset remains');
  for(const name of files.filter(name=>name.endsWith('.js')||name.endsWith('.mjs'))){
    const script=await readFile(new URL(name,assets),'utf8');
    assert.ok(!/elkjs|org\.eclipse\.elk|DOMPurify.{0,80}(?:version\s*=\s*["']3\.|3\.4\.17)|importScripts\([^)]*mermaid\.tiny/i.test(script),'Legacy ELK/Tiny/DOMPurify implementation marker in distribution');
  }
  const inventory=JSON.parse(await readFile(new URL('licenses/inventory.json',directory)));
  assert.deepEqual(inventory.mermaidModules,await verifyMermaidModules());
  assert.ok(!inventory.embeddedTiny);
  assert.ok(!(await readdir(new URL('licenses/',directory))).includes('mermaid-tiny'));
  const pwa=await readFile(new URL('pwa-manifest.json',directory),'utf8').catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
  if(pwa)assert.ok(!JSON.parse(pwa).assets.some(asset=>/mermaid(?:\.tiny|-tiny)|\/elkjs/i.test(asset.url)),'Legacy runtime/notice in PWA manifest');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  console.log(await verifyMermaidModules());
  if(process.argv.includes('--local-mcp'))await verifyMermaidDistribution(new URL('tools/local-mcp/dist/',root));
}
