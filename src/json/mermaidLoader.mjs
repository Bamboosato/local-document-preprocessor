let loading;
// Modules resolve once per realm. Vite inlines imports into the classic worker.
export function loadMermaid(){
  if(!loading)loading=Promise.all([import('@mermaid-js/mermaid-base'),import('@mermaid-js/diagram-flowchart')]).then(async ([{default:mermaid},{flowchart}])=>{
    if(!mermaid||typeof mermaid.initialize!=='function'||typeof mermaid.registerPlugins!=='function'||typeof mermaid.parse!=='function'||typeof mermaid.render!=='function'||!flowchart)throw Error('mermaid-api');
    await mermaid.registerPlugins([flowchart]);
    mermaid.initialize({startOnLoad:false,securityLevel:'stricter',theme:'default',maxTextSize:100000});
    return mermaid;
  }).catch(error=>{loading=undefined;throw error;});
  return loading;
}
