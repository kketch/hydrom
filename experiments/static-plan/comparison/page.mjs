import {hydrate as mainHydrate,mount as mainMount} from './main/src/index.js';
import {hydrate as incHydrate,mount as incMount} from './incremental-hydration/src/index.js';
import {plan,claim,claimFused} from '../plan.mjs';
import {List,OriginalList,Row,rowProps,N} from './fixture.mjs';
import {render as fluxRender} from './incremental-hydration/bench/fluxdom/List.flow.js';
import {hydrate as fluxHydrate} from '@fluxdom/runtime';
const host=document.getElementById('host');
const serverHTML=await (await fetch('/fixture.html')).text();
const fluxHTML=await (await fetch('/flux.html')).text();
let recipe,keep=[];
const failure=()=>{throw Error('mismatch')};
function compiled(root,fused=false) {
  recipe??=plan(Row);
  if(root.localName!=='ul'||root.attributes.length!==0)failure();
  const pending=[];let cursor=root.firstChild;
  for(let i=0;i<N;i++){
    const p=rowProps(i);
    cursor=fused?claimFused(recipe.tree,cursor,p,pending):claim(recipe.tape,cursor,p,pending);
  }
  if(cursor!==null)failure();
  for(let i=0;i<pending.length;i+=3)pending[i].addEventListener(pending[i+1],pending[i+2]);
  return {root,dispose(){for(let i=0;i<pending.length;i+=3)pending[i].removeEventListener(pending[i+1],pending[i+2]);}};
}
// Upstream reference-walk algorithm, now uses exactly the same callback factory as the other DOM rows.
function reference(parentNode) {
  let parent=parentNode,cursor=parentNode.firstChild;
  const stack=[],listeners=[];
  function open(tag,className) {
    const el=cursor;
    if(!el||el.nodeType!==1||el.localName!==tag)failure();
    if((el.getAttribute('class')??undefined)!==className||el.attributes.length!==(className?1:0))failure();
    cursor=el.nextSibling;
    stack.push(parent,cursor);parent=el;cursor=el.firstChild;
    return el;
  }
  function text(value) {
    const node=cursor;
    if(!node||node.nodeType!==3||node.data!==value)failure();
    cursor=node.nextSibling;
    return node;
  }
  function close(){if(cursor!==null)failure();cursor=stack.pop();parent=stack.pop();}
  function on(el,type,fn){listeners.push(el,type,fn);}
  const root=open('ul');
  for(let i=0;i<N;i++){
    const p=rowProps(i);
    open('li','row');open('span');text(p.label);close();
    const button=open('button');text('x');close();
    on(button,'click',p.onClick);close();
  }
  close();if(cursor!==null)failure();
  for(let i=0;i<listeners.length;i+=3)listeners[i].addEventListener(listeners[i+1],listeners[i+2]);
  return {root,dispose(){for(let i=0;i<listeners.length;i+=3)listeners[i].removeEventListener(listeners[i+1],listeners[i+2]);}};
}
const incremental=(Component=List)=>{const h=incHydrate(host.firstChild,Component,undefined,{strategy:'incremental'});if(h.strategy!=='incremental')throw Error('fallback');return h;};
const scenarios={
  'FluxDOM 0.1.0 hydrate': {setup:'flux',run:()=>{fluxHydrate(host,fluxRender);return {root:host.firstChild}}},
  'Hydrom main mount': {setup:'empty',run:()=>mainMount(host,List)},
  'Hydrom main hydrate': {setup:'html',run:()=>mainHydrate(host.firstChild,List)},
  'Hydrom incremental mount': {setup:'empty',run:()=>incMount(host,List)},
  'Hydrom incremental hydrate': {setup:'html',run:()=>incremental()},
  'Static-plan hydrate': {setup:'html',run:()=>compiled(host.firstChild)},
  'Fused-plan hydrate': {setup:'html',run:()=>compiled(host.firstChild,true)},
  'Reference walk': {setup:'html',run:()=>reference(host)},
  'Main hydrate (upstream fixture)': {setup:'html',run:()=>mainHydrate(host.firstChild,OriginalList)},
  'Incremental hydrate (upstream fixture)': {setup:'html',run:()=>incremental(OriginalList)}
};
const api={
 names:Object.keys(scenarios),
 buildFluxHTML:()=>fluxRender().outerHTML,
 setup(name){
  for(const handle of keep)handle?.dispose?.();
  keep=[];
  const type=scenarios[name].setup;
  if(type==='empty')host.replaceChildren();
  else host.innerHTML=type==='flux'?fluxHTML:serverHTML;
 },
 run(name){
  const h=scenarios[name].run();
  keep.push(h);return h;
 },
 one(name){
   api.setup(name);const t=performance.now();api.run(name);return performance.now()-t;
 },
 hot(name){
  const samples=[];
  for(let i=0;i<41;i++){
   const t=api.one(name);if(i>=10)samples.push(t);
  }
  api.setup(name);
  return samples;
 },
 async tasks(name){
  const samples=[];
  for(let i=0;i<41;i++){
    await new Promise(r=>setTimeout(r,0));
    const t=api.one(name);if(i>=10)samples.push(t);
  }
  api.setup(name);
  return samples;
 },
 correctness(name){
  api.setup(name);
  const old=host.firstChild;const nodes=old?Array.from(host.querySelectorAll('li, span, button, ul')):[];
  const orig=old?.outerHTML;
  const h=api.run(name);
  const rows=host.querySelectorAll('li');
  const buttons=host.querySelectorAll('button');
  if(rows.length!==N||buttons.length!==N||rows[0].querySelector('span').textContent!=='Row 0'||rows[N-1].querySelector('span').textContent!=='Row '+(N-1))throw Error('invalid tree '+name);
  const preserve=scenarios[name].setup==='html';
  if(preserve && (old!==h.root||old.outerHTML!==orig||nodes.some((n,i)=>n!==host.querySelectorAll('li, span, button, ul')[i])))throw Error('changed existing DOM '+name);
  buttons[0].click();buttons[N-1].click();
  if(rows[0].querySelector('span').textContent!=='clicked'||rows[N-1].querySelector('span').textContent!=='clicked')throw Error('listeners not working '+name);
  return {rows:rows.length,buttons:buttons.length,preserved:preserve,interactive:true};
 }
};
window.api=api;
