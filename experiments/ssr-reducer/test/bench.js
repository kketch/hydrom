// One warm render. Run: node experiments/ssr-reducer/test/bench.js linkedom|dom|reduce|hand [busy]
import {card,data,hand} from './card.js';import {document} from '../dom.js'
const [,,which='reduce',busy]=process.argv;globalThis.document=document
if(which==='linkedom')globalThis.document=(await import('linkedom')).parseHTML('<!doctype html><html></html>').document
const R=which==='reduce'?(await import('../reduce.js')).reduce:null
const wrap=f=>R?R(f):d=>f(d).outerHTML,f=which==='hand'?hand:wrap(card)
if(busy&&which!=='hand'){const {gen,DATA}=await import('./generate.js');let c=0;for(let j=1;c<60;j++){try{const g=wrap((0,eval)('('+gen(j)+')'));for(let i=0;i<3000;i++)g(DATA[1+i%3]);c++}catch{}}}
let n=0;const N=which==='linkedom'?20000:200000,r=[];for(let j=0;j<9;j++){const t=performance.now();for(let i=0;i<N;i++)n+=f(data[i&63]).length;r.push((performance.now()-t)*1e3/N)}
console.log(which.padEnd(9),(busy?'busy':'alone'),r.slice(2).sort((a,b)=>a-b)[3].toFixed(2),'us')
