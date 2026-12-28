import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,cp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {verifyMermaidModules} from './mermaid-modules.mjs';
test('module guard requires official pinned packages and rejects embedded/optional legacy dependencies',async()=>{
 const original=await verifyMermaidModules();assert.equal(original.length,4);
 const dir=await mkdtemp(join(tmpdir(),'ldp-mermaid-modules-'));
 try{
  for(const file of ['package.json','package-lock.json'])await cp(file,join(dir,file));
  for(const item of original){
   const target=join(dir,'node_modules',item.name);await mkdir(target,{recursive:true});
   for(const file of ['package.json','LICENSE',...(item.name==='@mermaid-js/core'?['THIRD_PARTY_NOTICES']:[])])await cp(join('node_modules',item.name,file),join(target,file));
  }
  const project=pathToFileURL(dir+'/');
  assert.deepEqual(await verifyMermaidModules(project),original);
  const lock=JSON.parse(await readFile(join(dir,'package-lock.json')));
  lock.packages['node_modules/hidden/node_modules/@mermaid-js/tiny']={version:'12.3.0'};
  await writeFile(join(dir,'package-lock.json'),JSON.stringify(lock));
  await assert.rejects(verifyMermaidModules(project),/Legacy or optional/);
  delete lock.packages['node_modules/hidden/node_modules/@mermaid-js/tiny'];
  await writeFile(join(dir,'package-lock.json'),JSON.stringify(lock));
  await rm(join(dir,'node_modules/@mermaid-js/core/THIRD_PARTY_NOTICES'));
  await assert.rejects(verifyMermaidModules(project));
 }finally{await rm(dir,{recursive:true,force:true});}
});
