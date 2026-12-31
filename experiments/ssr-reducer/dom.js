// SPDX-License-Identifier: MIT
// Tier 1: just enough DOM to run a component untouched. Anything missing throws instead of rendering wrong HTML.
import {esc,escA,VOIDS,RAWS,NO,tok,prop,props,data,bail} from './html.js'
class Text{constructor(d){this.data=String(d);this.nodeType=3}}
const strict=new Proxy({},{get:(_,p)=>typeof p==='symbol'?undefined:p==='toJSON'?undefined:bail('element.'+p+' is not supported'),
  set:(_,p)=>p.startsWith('on')||bail('element.'+String(p)+' is not supported')})
function Base(){};Base.prototype=strict
class El extends Base{
  tag;svg;at=new Map;ch=[];up=null;nodeType=1 // fields are defined, not set, so they never reach the strict prototype
  constructor(t,svg){super();this.tag=t;this.svg=svg}
  _in(a){const r=[];for(const c of a){
    if(c instanceof El){for(let p=this;p;p=p.up)p===c&&bail('element inside itself');if(!c.tag){r.push(...c._out())}else{if(c.up)c.up.ch.splice(c.up.ch.indexOf(c),1);r.push(c)}}
    else{const v=c instanceof Text?c.data:c;r.push(RAWS.has(this.tag)?String(v):esc(v))}}
    for(const c of r)if(c instanceof El)c.up=this
    return r}
  _out(){const c=this.ch;this.ch=[];for(const x of c)if(x instanceof El)x.up=null;return c}
  append(...a){this.ch.push(...this._in(a))}
  prepend(...a){this.ch.unshift(...this._in(a))}
  replaceChildren(...a){const n=this._in(a);for(const x of this._out())if(x instanceof El&&!n.includes(x))x.up=null;for(const x of n)if(x instanceof El)x.up=this;this.ch=n}
  appendChild(c){this.append(c);return c}
  setAttribute(n,v){this.at.set(this.svg?n:n.toLowerCase(),String(v))}
  removeAttribute(n){this.at.delete(this.svg?n:n.toLowerCase())}
  getAttribute(n){return this.at.get(this.svg?n:n.toLowerCase())??null}
  hasAttribute(n){return this.getAttribute(n)!==null}
  addEventListener(){}
  set textContent(v){this._out();if(v!=null)this.append(String(v))}
  set innerHTML(v){this._out();this.ch=[v===null?'':String(v)]}
  get classList(){const f=(n,on)=>{const v=tok(this.at.get('class')??NO,n,on);v===NO||this.at.set('class',v)}
    return {add:(...a)=>a.forEach(n=>f(n,true)),remove:(...a)=>a.forEach(n=>f(n,false)),toggle:(n,on)=>{f(n,on===undefined?undefined:!!on);return this.classList.contains(n)},contains:n=>(this.at.get('class')??'').split(/[\t\n\f\r ]+/).includes(n)}}
  get dataset(){return new Proxy({},{set:(_,k,v)=>(this.at.set(data('dataset.'+k),String(v)),true),get:(_,k)=>this.at.get(data('dataset.'+k))})}
  get outerHTML(){let s='';if(this.tag){s='<'+this.tag;for(const [k,v] of this.at)s+=' '+k+'="'+escA(v)+'"';s+='>';if(VOIDS.has(this.tag))return s}
    for(const c of this.ch)s+=typeof c==='string'?c:c.outerHTML
    return this.tag?s+'</'+this.tag+'>':s}
}
for(const p of props)Object.defineProperty(El.prototype,p,{
  get(){const x=prop(this.tag,p);return x.b?this.at.has(x.a):this.at.get(x.a)??''},
  set(v){const x=prop(this.tag,p);x.b?v?this.at.has(x.a)||this.at.set(x.a,''):this.at.delete(x.a):this.at.set(x.a,String(v))}})
const el=t=>{t=String(t).toLowerCase();return t==='template'?bail('<template> is not supported'):new El(t)}
export const document={createElement:el,createElementNS:(ns,t)=>ns==='http://www.w3.org/1999/xhtml'?el(t):new El(t,true),createTextNode:d=>new Text(d),createDocumentFragment:()=>new El('')}
