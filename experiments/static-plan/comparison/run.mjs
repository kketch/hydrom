import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import binary from '@sparticuz/chromium';
import {renderToHTML} from './incremental-hydration/src/server.js';
import {List} from './fixture.mjs';
import {compileFluxList} from './incremental-hydration/bench/fluxdom/compile.js';
compileFluxList();
const base=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const html=renderToHTML(List);let fluxHTML='';
const staticPaths=new Set(['/comparison/page.mjs','/comparison/fixture.mjs','/plan.mjs','/comparison/incremental-hydration/src/core.js','/comparison/incremental-hydration/src/claim.js','/comparison/incremental-hydration/src/index.js','/comparison/main/src/core.js','/comparison/main/src/index.js','/comparison/incremental-hydration/bench/fluxdom/List.flow.js']);
const server=createServer(async(req,res)=>{
  try{
    if(req.url==='/fixture.html'||req.url==='/flux.html'){res.setHeader('content-type','text/html');res.end(req.url==='/fixture.html'?html:fluxHTML);return;}
    if(req.url==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><meta charset=utf-8><div id=host></div><script type=importmap>{"imports":{"@fluxdom/runtime":"/node_modules/@fluxdom/runtime/dist/index.js"}}</script><script type=module src="/comparison/page.mjs"></script>');return;}
    if(!staticPaths.has(req.url)&&!/^\/node_modules\/@fluxdom\/runtime\/dist\/[A-Za-z0-9_/-]+\.js$/.test(req.url)){res.statusCode=404;res.end();return;}
    res.setHeader('content-type','text/javascript');
    res.end(await readFile(resolve(base,'.'+req.url)));
  }catch(e){res.statusCode=404;res.end();console.error(e.message);}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
const context=await browser.newContext();
console.log('Chromium',browser.version(),'Node',process.version);
const fresh=async()=>{const p=await context.newPage();p.on('pageerror',err=>console.error('PAGE',err.message));await p.goto(url);await p.waitForFunction(()=>window.api);return p;};
const median=a=>{const s=[...a].sort((a,b)=>a-b);return s[Math.floor(s.length/2)];};
const timeStats=a=>{const s=[...a].sort((a,b)=>a-b);return {median:median(a),p10:s[Math.floor(s.length*.1)],p90:s[Math.floor(s.length*.9)],samples:a};};
const measure=async cdp=>{
  for(let i=0;i<3;i++)await cdp.send('HeapProfiler.collectGarbage');
  const h=await cdp.send('Runtime.getHeapUsage');const d=await cdp.send('Memory.getDOMCounters');
  return {js:h.usedSize,blink:h.embedderHeapUsedSize??0,nodes:d.nodes,listeners:d.jsEventListeners};
};
try{
  const setup=await fresh();
  fluxHTML=await setup.evaluate(()=>window.api.buildFluxHTML());
  const names=await setup.evaluate(()=>window.api.names);
  await setup.close();
  const results=Object.fromEntries(names.map(n=>[n,{}]));
  for(const name of names){
    const p=await fresh();
    results[name].correctness=await p.evaluate(n=>window.api.correctness(n),name);
    await p.close();
    const w=await fresh();
    results[name].hot=timeStats(await w.evaluate(n=>window.api.hot(n),name));await w.close();
    console.log('HOT',name,results[name].hot.median.toFixed(2),results[name].correctness);
  }
  // Alternate scenario order across trials so thermal/load trends don't inherently favor one.
  for(let i=0;i<7;i++){
    for(let j=0;j<names.length;j++){
      const name=names[(i+j)%names.length],p=await fresh();
      const elapsed=await p.evaluate(n=>window.api.one(n),name);
      (results[name].coldSamples??=[]).push(elapsed);
      await p.close();
    }
    console.log('Cold round',i+1,'/ 7');
  }
  for(const name of names){results[name].cold=timeStats(results[name].coldSamples);}
  for(let i=0;i<5;i++){
    for(let j=0;j<names.length;j++){
      const name=names[(i+j)%names.length],p=await fresh(),cdp=await context.newCDPSession(p);
      await cdp.send('HeapProfiler.enable');
      const before=await measure(cdp);
      await p.evaluate(n=>{window.api.setup(n);window.api.run(n);},name);
      const after=await measure(cdp);
      const diff=Object.fromEntries(Object.keys(before).map(k=>[k,after[k]-before[k]]));diff.total=diff.js+diff.blink;
      (results[name].memorySamples??=[]).push(diff);
      await cdp.detach();await p.close();
    }
    console.log('Memory round',i+1,'/ 5');
  }
  for(const name of names){
    const a=results[name].memorySamples;results[name].memory=Object.fromEntries(Object.keys(a[0]).map(k=>[k,median(a.map(x=>x[k]))]));
  }
  console.table(Object.fromEntries(names.map(n=>[n,{hot:results[n].hot.median,cold:results[n].cold.median,MB:(results[n].memory.total/1e6).toFixed(3),MiB:(results[n].memory.total/1048576).toFixed(3),JS_KiB:(results[n].memory.js/1024).toFixed(1),Blink_KiB:(results[n].memory.blink/1024).toFixed(1),nodes:results[n].memory.nodes,listeners:results[n].memory.listeners}])));
  await writeFile(new URL('./results.json',import.meta.url),JSON.stringify({chromium:browser.version(),node:process.version,branches:{main:'346a2e0bd2b23eb3d4cfbad0df9a4c983b307d0cebef6c1a476c4a65c8896d99',incremental:'bc7a72359c31ade67039e94de05f7db05bc25d7c88304beda59481acb05f964f'},results},null,2));
}finally{await browser.close();server.close();}
