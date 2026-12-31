// SPDX-License-Identifier: MIT
import {document} from './dom.js'
let inside=0
// Cold: run fn untouched on the small DOM. After `hot` renders: load the reducer and switch over.
export const ssr=(fn,env,hot=100)=>{
  let n=0,go=null
  const slow=a=>{const old=globalThis.document;globalThis.document=document;inside++;try{return fn(...a).outerHTML}finally{inside--;globalThis.document=old}}
  const out=(...a)=>{
    if(inside)return fn(...a) // child of a component rendering on the small DOM: hand back the element
    if(go)try{return go(...a)}catch(e){const h=slow(a);go=null;out.why=e.message;return h} // a real user error throws again in slow()
    if(++n===hot)out.ready=import('./reduce.js').then(m=>{go=m.reduce(fn,env)}).catch(e=>{out.why=e.message})
    return slow(a)}
  out.ssr=true;return out}
