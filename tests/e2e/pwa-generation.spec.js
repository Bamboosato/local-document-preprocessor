import {test,expect} from '@playwright/test';
import {cp,mkdtemp,mkdir,readFile,writeFile,symlink,rm} from 'node:fs/promises';
import {resolve,join,extname,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {buildPwaManifest} from '../../scripts/build-pwa-manifest.mjs';

let temporary,server,base,current='A',blocked='',blockedHits=0,legacy=false,builds={};
let updateInstallHold;
let updateRequests;
const updateNotice='変換結果があれば保存し、アプリを開きなおしてください。';
const updateNoticeForA=updateNotice;
const root=process.cwd();
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
test.beforeAll(async()=>{
  test.setTimeout(120000);
  temporary=await mkdtemp(join(tmpdir(),'ldp-pwa-browser-'));
  for(const version of ['A','B']){
    // Optional fixed previous-product build exercises Tiny 12.3.0 -> v13.
    // Default CI still exercises two different builds of the current product.
    if(version==='A'&&process.env.PWA_MIGRATION_OLD_DIST){
      const dist=resolve(process.env.PWA_MIGRATION_OLD_DIST);
      const html=await readFile(join(dist,'index.html'),'utf8');
      if(!html.includes('ldp-generation'))throw Error('old fixture has no generation');
      builds.A={dist,manifest:JSON.parse(await readFile(join(dist,'pwa-manifest.json'),'utf8'))};
      const inventory=JSON.parse(await readFile(join(dist,'licenses/inventory.json'),'utf8'));
      const oldTiny=builds.A.manifest.assets.find(asset=>/\/mermaid\.tiny-.*\.js$/.test(asset.url));
      const expected='c41f5236091b83f524c4940f97a16b2b14a76f21ff84aea4fd6b66421d8a2a9a';
      if(!oldTiny||inventory.embeddedTiny?.version!=='12.3.0'||oldTiny.sha256!==expected||digest(await readFile(join(dist,oldTiny.url.slice(1))))!==expected)throw Error('old Tiny 12.3 fixture identity mismatch');
      for(const asset of builds.A.manifest.assets){const bytes=await readFile(join(dist,decodeURIComponent(asset.url.slice(1))));if(bytes.length!==asset.bytes||digest(bytes)!==asset.sha256)throw Error('old generation asset mismatch');}
      continue;
    }
    const project=join(temporary,version);await mkdir(project);
    for(const file of ['src','public','index.html','package.json','tools/local-mcp/README.md'])await cp(resolve(root,file),join(project,file),{recursive:true});
    await symlink(resolve(root,'node_modules'),join(project,'node_modules'),process.platform==='win32'?'junction':'dir');
    const app=join(project,'src/App.tsx');await writeFile(app,(await readFile(app,'utf8')).replaceAll('Local Document Preprocessor',`PWA fixture ${version}`));
    const worker=join(project,'src/json/json.worker.ts');await writeFile(worker,(await readFile(worker,'utf8'))+`\n(self as unknown as {fixture:string}).fixture=${JSON.stringify(version)};\n`);
    execFileSync(process.execPath,[resolve(root,'node_modules/vite/bin/vite.js'),'build',project,'--config',resolve(root,'vite.config.ts')],{cwd:root,stdio:'pipe',windowsHide:true});
    const dist=join(project,'dist');await cp(resolve(root,'dist/licenses'),join(dist,'licenses'),{recursive:true});
    builds[version]={dist,manifest:await buildPwaManifest(dist)};
  }
  for(const build of Object.values(builds))build.licenseInventorySha256=digest(await readFile(join(build.dist,'licenses/inventory.json')));
  if(process.env.PWA_MIGRATION_OLD_DIST&&builds.A.licenseInventorySha256===builds.B.licenseInventorySha256)throw Error('old/new notice inventories must differ for version migration');
  server=createServer(async(request,response)=>{
    try{
      const path=decodeURIComponent(new URL(request.url,'http://fixture').pathname);
      if(current==='B')updateRequests?.push(path);
      if(legacy&&current==='A'&&path==='/sw.js'){
        // Migration fixture reproduces v1's network-first HTML, static cache,
        // skipWaiting/claim and absence of the new status protocol.
        response.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'});
        response.end(`const C='ldp-static-v1';self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(['/'])).then(()=>self.skipWaiting())));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==self.location.origin||u.search)return;e.respondWith((async()=>{const c=await caches.open(C);if(u.pathname==='/'){try{const r=await fetch(e.request);await c.put(e.request,r.clone());return r;}catch{return c.match(e.request);}}return await c.match(e.request)||fetch(e.request);})());});`);return;
      }
      if(blocked&&current==='B'&&path===blocked){blockedHits++;response.writeHead(503);response.end('fixture missing');return;}
      const directory=builds[current].dist,file=resolve(directory,'.'+(path==='/'?'/index.html':path));
      if(current==='B'&&path==='/index.html'&&updateInstallHold)await updateInstallHold;
      if(!file.startsWith(directory+sep)){response.writeHead(404);response.end();return;}
      const bytes=await readFile(file),mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.wasm':'application/wasm','.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json'}[extname(file)]??'text/plain';
      response.writeHead(200,{'content-type':mime,'cache-control':'no-store'});response.end(bytes);
    }catch{response.writeHead(404);response.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;
});
test.afterAll(async()=>{
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  if(temporary){if(!resolve(temporary).startsWith(resolve(tmpdir())+sep)||!temporary.includes('ldp-pwa-browser-'))throw Error('unsafe-cleanup');await rm(temporary,{recursive:true,force:true});}
});
test.beforeEach(()=>{current='A';blocked='';blockedHits=0;legacy=false;});
async function controlled(page){
  await page.goto(base);await expect.poll(()=>page.evaluate(async()=>!!(await navigator.serviceWorker.getRegistration())?.active),{timeout:30000}).toBe(true);
  await page.reload();
  await expect.poll(()=>page.evaluate(()=>Boolean(navigator.serviceWorker.controller)),{timeout:30000}).toBe(true);
  await expect(page.locator('.pwa-status')).toHaveCount(0,{timeout:30000});
}
const json=(name,text)=>({name,mimeType:'application/json',buffer:Buffer.from(text)});
async function convert(page,name,value,style='items'){
  await page.locator('input[type=file]').setInputFiles(json(name,JSON.stringify({value})));
  if(style==='mermaid')await page.getByRole('radio',{name:'Mermaid構造図',exact:true}).check();
  await page.getByRole('button',{name:'この設定に決定',exact:true}).click();await page.getByRole('button',{name:'1 ファイルを変換',exact:true}).click();await expect(page.locator('.result-card')).toContainText(value);
}
test('PG-01 actual A/B builds wait for every old tab; old lazy worker and offline B conversion remain generation-correct',async({browser})=>{
  test.setTimeout(60000); // Two installs plus first-use offline JSON/SVG/PDF/CSV.
  const context=await browser.newContext(),a=await context.newPage();
  let releaseUpdateInstall;
  try{
    await a.setViewportSize({width:375,height:812});
    await controlled(a);await expect(a.getByRole('heading',{name:'PWA fixture A',exact:true})).toBeVisible();await convert(a,'A.json','PRESERVED_A');
    const second=await context.newPage();await second.goto(base);
    const pages=[a,second];
    const before=await Promise.all(pages.map(page=>page.locator('.drop-zone').boundingBox()));
    if(!process.env.PWA_MIGRATION_OLD_DIST){
      updateInstallHold=new Promise(resolve=>{releaseUpdateInstall=resolve;});
    }
    updateRequests=[];
    current='B';
    await a.evaluate(async()=>{await(await navigator.serviceWorker.getRegistration()).update();});
    if(releaseUpdateInstall){
      for(const [index,page] of pages.entries()){
        await expect(page.locator('.offline-badge')).toHaveText('更新を準備中');
        await expect(page.getByText(updateNotice,{exact:true})).toBeHidden();
        expect(await page.locator('.drop-zone').boundingBox()).toEqual(before[index]);
      }
      releaseUpdateInstall();
    }
    await expect(a.getByText(updateNoticeForA,{exact:true})).toBeVisible({timeout:30000});await expect(a.locator('.result-card')).toContainText('PRESERVED_A');
    const previousHashes=new Map(builds.A.manifest.assets.map(asset=>[asset.url,asset.sha256]));
    const assets=builds.B.manifest.assets;
    const changed=assets.filter(asset=>previousHashes.get(asset.url)!==asset.sha256);
    const assetPaths=new Set(assets.map(asset=>decodeURIComponent(asset.url)));
    expect(updateRequests.filter(path=>assetPaths.has(path)).sort()).toEqual(changed.map(asset=>decodeURIComponent(asset.url)).sort());
    test.info().annotations.push({type:'PWA update',description:`${changed.length}/${assets.length} assets fetched, ${changed.reduce((sum,asset)=>sum+asset.bytes,0)} uncompressed bytes`});
    if(releaseUpdateInstall){
      for(const [index,page] of pages.entries()){
        await expect(page.locator('.offline-badge')).toHaveText('更新できます');
        await expect(page.locator('.hero').getByText(updateNotice,{exact:true})).toBeVisible();
        await expect(page.locator('.pwa-status')).toHaveCount(0);
        expect(await page.locator('.drop-zone').boundingBox()).toEqual(before[index]);
      }
    }
    await expect(a.getByText('オフライン可',{exact:true})).toHaveCount(0);
    await expect(second.getByRole('heading',{name:'PWA fixture A',exact:true})).toBeVisible();
    await context.setOffline(true);
    const oldNoticeHash=await second.evaluate(async()=>{const bytes=await(await fetch('/licenses/inventory.json')).arrayBuffer();return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');});
    expect(oldNoticeHash).toBe(builds.A.licenseInventorySha256);
    await convert(second,'late-A.json','OLD_LAZY_WORKER_A','mermaid');await expect(second.locator('.json-svg svg')).toBeVisible();await context.setOffline(false);
    await a.close();await expect(second.getByRole('heading',{name:'PWA fixture A',exact:true})).toBeVisible();
    let next;for(const worker of context.serviceWorkers())if(await worker.evaluate(()=>self.__LDP_BUILD__?.id)===builds.B.manifest.id)next=worker;
    expect(next).toBeDefined();
    // Do not open a new A client while waiting for B to finish activation.
    await second.close();await expect.poll(()=>next.evaluate(()=>!self.registration.waiting&&self.registration.active?.state==='activated'),{timeout:30000}).toBe(true);
    const b=await context.newPage();await b.goto(base);await expect(b.getByRole('heading',{name:'PWA fixture B',exact:true})).toBeVisible();
    const caches=await b.evaluate(()=>window.caches.keys());expect(caches).toEqual(['ldp-static-'+builds.B.manifest.id]);
    await context.setOffline(true);await b.reload();await convert(b,'B.json','OFFLINE_B','mermaid');await expect(b.locator('.json-svg svg')).toBeVisible();
    await convert(b,'B-table.json','OFFLINE_TABLE_B');
    // The newly activated generation must carry matching originals, not just a working renderer.
    const notices=await b.evaluate(async()=>{
      const inventory=await(await fetch('/licenses/inventory.json')).json();
      const manifest=await(await fetch('/pwa-manifest.json')).json();
      if(inventory.embeddedTiny||manifest.assets.some(item=>/mermaid(?:\.tiny|-tiny)|\/elkjs/i.test(item.url)))return false;
      const modules=inventory.packages.filter(p=>p.name.startsWith('@mermaid-js/'));
      if(modules.length!==4||modules.some(p=>p.version!=='13.0.0'))return false;
      for(const item of modules.flatMap(p=>p.originals)){
        const response=await fetch('/licenses/'+item.path);if(!response.ok)return false;
        const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await response.arrayBuffer()))].map(b=>b.toString(16).padStart(2,'0')).join('');
        if(hash!==item.sha256)return false;
      }
      const cache=await caches.open('ldp-static-'+manifest.id);
      return !(await cache.keys()).some(req=>/mermaid(?:\.tiny|-tiny)|\/elkjs/i.test(req.url));
    });expect(notices).toBe(true);
    await b.locator('input[type=file]').setInputFiles([{name:'offline.pdf',mimeType:'application/pdf',buffer:await readFile(resolve(root,'tests/fixtures/pdf/normal-machine-readable.pdf'))},{name:'offline.csv',mimeType:'text/csv',buffer:Buffer.from('name,value\nOFFLINE_CSV,2\n')}]);
    await expect(b.getByText('構造確認中',{exact:true})).toHaveCount(0);await b.getByRole('button',{name:'2 ファイルを変換',exact:true}).click();await expect(b.locator('.result-card')).toHaveCount(2);await expect(b.locator('.result-card').filter({has:b.getByRole('heading',{name:'offline.csv',exact:true})})).toContainText('OFFLINE_CSV');
    for(const card of await b.locator('.result-card').all())await expect(card.getByRole('button',{name:'Markdown をダウンロード',exact:true})).toBeEnabled();
  }finally{releaseUpdateInstall?.();updateInstallHold=undefined;updateRequests=undefined;await context.close();}
});
test('PG-02 failed B install preserves A and explicit update retry can prepare B',async({browser})=>{
  const context=await browser.newContext(),page=await context.newPage();
  try{
    await controlled(page);await convert(page,'safe.json','KEPT_ON_FAILURE');expect(await page.evaluate(()=>caches.keys())).toEqual(['ldp-static-'+builds.A.manifest.id]);current='B';blocked=new URL(builds.B.manifest.assets.find(asset=>asset.url.includes('json.worker-')).url,base).pathname;
    await page.evaluate(async()=>{await(await navigator.serviceWorker.getRegistration()).update();});
    await expect(page.getByRole('button',{name:'もう一度試す',exact:true})).toBeVisible({timeout:30000});await expect(page.locator('.result-card')).toContainText('KEPT_ON_FAILURE');
    await expect.poll(()=>blockedHits).toBeGreaterThan(0);
    await page.waitForFunction(async()=>{const r=await navigator.serviceWorker.getRegistration();return !r.installing&&!r.waiting;});
    const state=await page.evaluate(async({a,b})=>{
      const names=await caches.keys(),old=await(await caches.open('ldp-static-'+a)).match('/__ldp_static_ready__');
      const candidate=names.includes('ldp-static-'+b)?await(await caches.open('ldp-static-'+b)).match('/__ldp_static_ready__'):undefined;
      const active=await new Promise((resolve,reject)=>{const channel=new MessageChannel(),timer=setTimeout(()=>reject(new Error('active status timeout')),5000);channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();resolve(event.data);};navigator.serviceWorker.controller.postMessage({type:'LDP_STATUS'},[channel.port2]);});
      return {oldReady:old?await old.text():null,candidateReady:candidate?await candidate.text():null,active};
    },{a:builds.A.manifest.id,b:builds.B.manifest.id});
    expect(state.oldReady).toBe(builds.A.manifest.id);expect(state.candidateReady).toBeNull();expect(state.active.generation).toBe(builds.A.manifest.id);expect(state.active.complete).toBe(true);
    blocked='';await page.getByRole('button',{name:'もう一度試す',exact:true}).click();await expect(page.getByText(updateNoticeForA,{exact:true})).toBeVisible({timeout:30000});
    await expect(page.locator('.result-card')).toContainText('KEPT_ON_FAILURE');
  }finally{await context.close();}
});
test('PG-03 evicted lazy JSON worker fails offline without false output; online asset repair recovers',async({browser})=>{
  const context=await browser.newContext(),page=await context.newPage();
  try{
    await controlled(page);const asset=builds.A.manifest.assets.find(asset=>asset.url.includes('json.worker-')).url;
    await page.evaluate(async({name,asset})=>{await(await caches.open(name)).delete(asset);},{name:'ldp-static-'+builds.A.manifest.id,asset});
    await context.setOffline(true);await page.locator('input[type=file]').setInputFiles(json('missing.json','{"value":"RECOVERED"}'));
    await expect(page.getByText(/ネットなしでは一部の機能を使えません/)).toBeVisible();await expect(page.locator('.result-card')).toHaveCount(0);
    await expect(page.getByText('オフライン可',{exact:true})).toHaveCount(0);
    await context.setOffline(false);await page.getByRole('button',{name:'もう一度試す',exact:true}).click();
    await expect.poll(()=>page.evaluate(async({name,asset})=>Boolean(await caches.match(asset,{cacheName:name})),
      {name:'ldp-static-'+builds.A.manifest.id,asset}),{timeout:30000}).toBe(true);
    await context.setOffline(true);
    await convert(page,'retry.json','RECOVERED');
    await expect(page.getByText('オフライン可',{exact:true})).toBeVisible();
    await expect(page.locator('.pwa-status')).toHaveCount(0);
  }finally{await context.close();}
});
test('PG-04 legacy v1 controlling new HTML cannot enable conversion; closing all clients finishes migration',async({browser})=>{
  test.setTimeout(60000);legacy=true;const context=await browser.newContext(),old=await context.newPage();
  try{
    await old.goto(base);await old.waitForFunction(()=>!!navigator.serviceWorker.controller);current='B';await old.evaluate(async()=>{await(await navigator.serviceWorker.getRegistration()).update();});
    await expect.poll(()=>old.evaluate(async()=>!!(await navigator.serviceWorker.getRegistration()).waiting),{timeout:30000}).toBe(true);
    const mixed=await context.newPage();await mixed.goto(base);await expect(mixed.getByRole('heading',{name:'PWA fixture B',exact:true})).toBeVisible();
    await mixed.locator('input[type=file]').setInputFiles(json('guard.json','{"value":"NO_MIXED_SUCCESS"}'));await mixed.getByRole('button',{name:'この設定に決定',exact:true}).click();
    await expect(mixed.getByRole('button',{name:'1 ファイルを変換',exact:true})).toBeDisabled();await expect(mixed.getByText(updateNotice,{exact:true})).toBeVisible();await expect(mixed.locator('.result-card')).toHaveCount(0);
    let next;for(const worker of context.serviceWorkers())if(await worker.evaluate(()=>self.__LDP_BUILD__?.id)===builds.B.manifest.id)next=worker;expect(next).toBeDefined();
    await old.close();await mixed.close();await expect.poll(()=>next.evaluate(()=>!self.registration.waiting&&self.registration.active?.state==='activated'),{timeout:30000}).toBe(true);
    const page=await context.newPage();await page.goto(base);await convert(page,'migrated.json','MIGRATION_COMPLETE');expect(await page.evaluate(()=>caches.keys())).toEqual(['ldp-static-'+builds.B.manifest.id]);
  }finally{await context.close();}
});
test('PG-05 lost HTML can prepare the next build from the recovery page without discarding another tab',async({browser})=>{
  test.setTimeout(60000);const context=await browser.newContext(),old=await context.newPage();
  try{
    await controlled(old);await convert(old,'kept.json','RECOVERY_PRESERVES_OTHER_TAB');current='B';blocked=new URL(builds.B.manifest.assets.find(asset=>asset.url.includes('json.worker-')).url,base).pathname;
    await old.evaluate(async name=>{await(await caches.open(name)).delete('/index.html');},'ldp-static-'+builds.A.manifest.id);
    const recovery=await context.newPage();const response=await recovery.goto(base);expect(response.status()).toBe(503);await expect(recovery.getByRole('heading',{name:'オフライン資産を利用できません',exact:true})).toBeVisible();
    await recovery.getByRole('button',{name:'更新を確認',exact:true}).click();await expect(recovery.getByText(/更新を準備できませんでした/)).toBeVisible({timeout:30000});await expect(recovery.getByRole('button',{name:'更新を確認',exact:true})).toBeEnabled();
    blocked='';await recovery.getByRole('button',{name:'更新を確認',exact:true}).click();await expect(recovery.getByText(/更新の準備ができました/)).toBeVisible({timeout:30000});await expect(old.locator('.result-card')).toContainText('RECOVERY_PRESERVES_OTHER_TAB');
    let next;for(const worker of context.serviceWorkers())if(await worker.evaluate(()=>self.__LDP_BUILD__?.id)===builds.B.manifest.id)next=worker;expect(next).toBeDefined();
    await old.close();await recovery.close();await expect.poll(()=>next.evaluate(()=>!self.registration.waiting&&self.registration.active?.state==='activated'),{timeout:30000}).toBe(true);
    const page=await context.newPage();await page.goto(base);await expect(page.getByRole('heading',{name:'PWA fixture B',exact:true})).toBeVisible();
  }finally{await context.close();}
});
