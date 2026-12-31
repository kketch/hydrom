// SPDX-License-Identifier: MIT
// Tier 2: the parser's consumer. Runs the component once on what is known without data:
// static DOM calls turn into HTML text here, and only data-dependent steps are left for render time.
import {parse} from './parse.js'
import {esc,escA,VOIDS,RAWS,NO,tok,prop,data,bail} from './html.js'
const LIT=0,DYN=1,EL=2,FN=3,LIST=4,COND=5,FREE=6,REF=7,NONE=8,SPREAD=9
const MARK={t:LIT,v:''},DOC={t:REF,n:'document'},none={t:NONE},dyn=f=>({t:DYN,f}),GLOBAL={String,Number,Math,JSON,Object,Array,encodeURIComponent,parseInt,parseFloat}
const B={'+':(a,b)=>f=>a(f)+b(f),'-':(a,b)=>f=>a(f)-b(f),'*':(a,b)=>f=>a(f)*b(f),'/':(a,b)=>f=>a(f)/b(f),'%':(a,b)=>f=>a(f)%b(f),
'===':(a,b)=>f=>a(f)===b(f),'!==':(a,b)=>f=>a(f)!==b(f),'==':(a,b)=>f=>a(f)==b(f),'!=':(a,b)=>f=>a(f)!=b(f),'<':(a,b)=>f=>a(f)<b(f),'>':(a,b)=>f=>a(f)>b(f),
'<=':(a,b)=>f=>a(f)<=b(f),'>=':(a,b)=>f=>a(f)>=b(f),'&&':(a,b)=>f=>a(f)&&b(f),'||':(a,b)=>f=>a(f)||b(f),'??':(a,b)=>f=>a(f)??b(f)}
// reads happen after the parse-time order, so methods that change data would be seen too early or too late
const MUTATES=/^(push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin|set|add|delete|clear|next|exec|assign|defineProperty)$/
// A render step is one closure: frame -> string. Steps are joined in a tree, so there is no loop or switch at render time.
const text=(s,g)=>f=>s+esc(g(f)),textc=(s,g)=>f=>{const v=g(f);return v==null?s:s+esc(v)},attr1=(s,g)=>f=>s+escA(g(f)),raw=(s,g)=>f=>s+g(f)
const opt=(s,a,g)=>f=>{const v=g(f);return v===NO?s:s+a+escA(v)+'"'}
const iff=(s,g,a,b)=>f=>s+(g(f)?a(f):b(f))
const map=(s,g,r,n)=>f=>{const l=g(f);let o=s;Array.isArray(l)||bail('not an array');f[n+2]=l;for(let j=0;j<l.length;j++){f[n]=l[j];f[n+1]=j;o+=r(f)}return o}
const join=a=>a.length===1?a[0]:a.length===2?(([a,b])=>f=>a(f)+b(f))(a):a.length===3?(([a,b,c])=>f=>a(f)+b(f)+c(f))(a):a.length===4?(([a,b,c,d])=>f=>a(f)+b(f)+c(f)+d(f))(a):join(Array.from({length:Math.ceil(a.length/4)},(_,i)=>join(a.slice(i*4,i*4+4))))
// known values -> steps, gluing neighbouring static text together
const region=(c,pre=[])=>{const ops=[];let s=''
  const op=x=>{ops.push(x);s=''}
  const child=c=>{
    if(Array.isArray(c))return c.forEach(child)
    switch(c.t){
      case LIT:s+=c.tc&&c.v==null?'':c.raw?c.v:esc(c.v);break
      case DYN:op((c.raw?raw:c.tc?textc:text)(s,c.f));break
      case EL:el(c);break
      case LIST:op(map(s,c.f,c.r,c.n));break
      case COND:{const a=region(c.a),b=region(c.b);a.lit===b.lit&&a.lit!==undefined?s+=a.lit:op(iff(s,c.f,a,b));break}
      default:bail('not a child')}}
  const el=e=>{
    if(e.tag){s+='<'+e.tag;for(const [n,v] of e.at){const a=` ${n}="`
      if(v.t===LIT)v.v===NO||(s+=a+escA(v.v)+'"');else if(v.opt)op(opt(s,a,v.f));else{op(attr1(s+a,v.f));s='"'}}
      s+='>';if(VOIDS.has(e.tag))return}
    e.ch.forEach(child);if(e.tag)s+=`</${e.tag}>`}
  child(c)
  const lit=s
  if(!ops.length&&!pre.length)return Object.assign(()=>lit,{lit})
  if(s||!ops.length)ops.push(()=>lit)
  const go=join(ops)
  return pre.length?f=>{for(let i=0;i<pre.length;i++)f[pre[i].n]=pre[i].f(f);return go(f)}:go}
const markup=v=>v.raw||v.t===EL||v.t===COND||v.t===LIST
const isEl=v=>v.t===EL||v.t===COND&&isEl(v.a)&&isEl(v.b)
const same=(p,a)=>p.every((x,i)=>x===a[i])
const str=v=>v===NO?'':String(v)
const val=v=>{
  if(v.raw)bail('markup used as data')
  switch(v.t){case LIT:return ()=>v.v;case DYN:return v.f
    case FREE:return bail(v.n+' is outside the function: pass it in env')
    case REF:if(v.o){const a=v.o.at.get(prop(v.o.tag,v.n).a);if(!a)return ()=>'';const g=val(a);if(!prop(v.o.tag,v.n).b)return f=>str(g(f))}}
  bail('DOM value used as data '+v.t+(v.n||''))}
export function reduce(fn,env={}){
  let fs=null,sc=null,slots=0,els=[],vars=[] // fs: current function, sc: current block
  const snap=()=>[els.map(e=>[e.at,e.ch,e.used]),vars.map(v=>v.v)]
  const back=([e,v])=>{e.forEach((s,i)=>{[els[i].at,els[i].ch,els[i].used]=s});v.forEach((x,i)=>{vars[i].v=x})}
  const find=n=>{for(let s=sc;s;s=s.up)if(s.v.has(n))return s.v.get(n)}
  const slot=v=>{if(v.t===REF&&v.o)v=dyn(val(v));if(v.t!==DYN||v.raw||v.s)return v
    const n=slots++,g=fs.g,x=v.f;fs.pre.push({n,f:g?f=>g(f)?x(f):undefined:x});return {t:DYN,f:f=>f[n],s:1,n0:n}}
  const pick=(g,x,y)=>{if(x===y)return x
    if(x.t===NONE||y.t===NONE)return none
    if(x.t===FREE||x.t===FN)return {t:FREE,n:x.n||'function'};if(y.t===FREE||y.t===FN)return {t:FREE,n:y.n||'function'}
    if(markup(x)||markup(y))return {t:COND,f:g,a:x,b:y}
    const a=val(x),b=val(y),p=x.v,q=y.v;return dyn(x.t===LIT&&y.t===LIT?f=>g(f)?p:q:f=>g(f)?a(f):b(f))}
  // run both branches from the same state, then join what they changed
  const fork=(g,A,B)=>{const s0=snap(),old=fs.g
    fs.g=old?f=>old(f)&&g(f):g;const x=A()||none,s1=snap();back(s0)
    fs.g=old?f=>old(f)&&!g(f):f=>!g(f);const y=B()||none,s2=snap();fs.g=old
    s0[0].forEach(([,p],i)=>{const e=els[i],[at1,a,u1]=s1[0][i],[at2,b,u2]=s2[0][i]
      e.used=u1||u2
      if(a!==b)e.ch=same(p,a)&&same(p,b)?[...p,{t:COND,f:g,a:a.slice(p.length),b:b.slice(p.length)}]:[{t:COND,f:g,a,b}]
      if(at1!==at2){const m=new Map;for(const n of [...at1.keys(),...at2.keys()]){const v=at1.get(n),w=at2.get(n);if(v===w){m.set(n,v);continue}
        const c=v?val(v):()=>NO,d=w?val(w):()=>NO;m.set(n,{t:DYN,f:f=>g(f)?c(f):d(f),opt:[v,w].some(x=>!x||x.opt||x.v===NO)})}
        e.at=m}})
    s0[1].forEach((_,i)=>{const a=s1[1][i],b=s2[1][i];vars[i].v=a===b?a:markup(a)||markup(b)||a.t>DYN||b.t>DYN?pick(g,a,b):slot(pick(g,a,b))})
    return [x,y]}
  const kid=(c,raw)=>{switch(c.t){
    case EL:if(c.r!==fs)bail('element from another function');if(c.used)bail('element moved');c.used=true;return c
    case COND:Array.isArray(c.a)||(kid(c.a),kid(c.b));return c
    case LIST:return c
    case SPREAD:return c.v.t===LIST?c.v:(n=>({t:LIST,f:val(c.v),n,r:region(dyn(f=>f[n]))}))((slots+=3)-3)
    case LIT:case DYN:return c
    default:return dyn(val(c))}}
  const kids=a=>a.map(c=>c.t===LIST?bail('append(array)'):kid(c))
  const attr=(e,n,v)=>{if(v.t!==LIT)v=v.opt?v:dyn(val(v));e.at=new Map(e.at).set(n,v);return none}
  const cls=(e,a,on)=>{for(const n of a){const o=e.at.get('class')||{t:LIT,v:NO},g=val(o),k=val(n)
    attr(e,'class',o.t===LIT&&n.t===LIT&&on?.t===LIT?{t:LIT,v:tok(o.v,n.v,on.v)}:{t:DYN,opt:1,f:(h=>f=>{const x=h?.(f);return tok(g(f),k(f),x===undefined?x:!!x)})(on&&val(on))})}return none}
  const lambda=v=>{if(v.t!==FN)return val(v);if(v.fx||v.np>2)bail('callback');const {n,pre}=v,g=v.v.t===FN?bail('callback'):val(v.v)
    return f=>(x,y)=>{f[n]=x;f[n+1]=y;for(const p of pre)f[p.n]=p.f(f);return g(f)}}
  const make=(tag,svg)=>{RAWS.has(tag)&&bail(`<${tag}>`);const e={t:EL,tag,svg,at:new Map,ch:[],r:fs,used:false};els.push(e);return e}
  const lit=v=>({t:LIT,v}),low=(e,a)=>a.t!==LIT?bail('dynamic attribute name'):e.svg?String(a.v):String(a.v).toLowerCase()
  const b={none,lit,slot,
    enter(){sc=fs={up:sc,fs,v:new Map,n:slots,np:0,pre:[],g:null,s:snap(),els:els.length,vars:vars.length};slots+=3
      for(const e of els)e.ch=[...e.ch,MARK]},
    param(j){j<3||bail('more than 3 parameters');fs.np=j+1;const n=fs.n+j;return {t:DYN,f:f=>f[n],s:1,n0:n}},
    leave(v){const {n,np,pre,s}=fs,me=fs;let r=null,fx=null
      s[0].forEach(([at,ch,used],i)=>{const e=els[i];if(e.at!==at||e.used!==used||!same(ch,e.ch)||e.ch[ch.length]!==MARK)fx='changes outer elements'
        else if(e.ch.length>ch.length+1&&typeof fx!=='string')(fx||=[]).push([e,e.ch.slice(ch.length+1)])})
      s[1].forEach((x,i)=>{if(vars[i].v!==x)fx='changes outer variables'})
      if(markup(v)&&!v.raw)try{r=region(kid(v),pre)}catch(e){fx=e.message}
      if(Array.isArray(fx))fx=fx.map(([e,c])=>[e,region(c,pre)])
      back(s);els.length=me.els;vars.length=me.vars;fs=me.fs;sc=me.up
      return {t:FN,v,n,np,pre,r,fx}},
    open(){const s=sc;sc={up:s,v:new Map};return ()=>{sc=s}},
    decl(n,v){const c={v:slot(v)};vars.push(c);sc.v.set(n,c)},
    assign(n,v){(find(n)||bail('assigns outer '+n)).v=slot(v)},
    stmt(v){v.t===NONE||v.t===LIT||bail('statement with unknown effect')},
    id(n){const c=find(n);if(c)return c.v
      if(n==='document')return DOC
      return Object.hasOwn(env,n)?{t:DYN,f:()=>env[n],c:env[n]}:Object.hasOwn(GLOBAL,n)?dyn(()=>GLOBAL[n]):{t:FREE,n}},
    inert:l=>l.t===REF&&l.o&&(l.n.startsWith('on')||l.n==='addEventListener'),
    get:(o,n)=>o===DOC?{t:REF,n}:o.t===EL?{t:REF,o,n}:o.t===REF&&/^(classList|dataset)$/.test(o.n)?{t:REF,o:o.o,n:o.n+'.'+n}:o.t===FREE?o:(g=>({t:DYN,f:(i=>i===undefined?f=>g(f)[n]:f=>f[i][n])(o.n0),o:g,k:()=>n,n,fresh:o.fresh}))(val(o)),
    idx:(o,e)=>{if(o.t===FREE)return o;const g=val(o),k=val(e);return {t:DYN,f:f=>g(f)[k(f)],o:g,k}},
    set(l,v){
      if(l.t===FREE)return l
      if(l.t!==REF||!l.o)bail('assignment');const e=l.o,n=l.n
      if(b.inert(l))return none
      if(n.startsWith('dataset.'))return attr(e,data(n),v)
      switch(n){
        case 'textContent':e.ch=[v.t===LIT?{...v,tc:1}:{t:DYN,f:val(v),tc:1}];return none
        case 'innerHTML':e.ch=[v.t===LIT?{t:LIT,raw:1,v:v.v===null?'':String(v.v)}:(g=>({t:DYN,raw:1,f:f=>{const x=g(f);return x===null?'':x}}))(val(v))];return none}
      const p=prop(e.tag,n)
      if(!p.b)return attr(e,p.a,v)
      if(v.t!==LIT)return attr(e,p.a,(g=>({t:DYN,opt:1,f:f=>g(f)?'':NO}))(val(v)))
      if(v.v)return attr(e,p.a,lit(''));e.at=new Map(e.at);e.at.delete(p.a);return none},
    call(c,a){
      if(c.t===REF&&!c.o)switch(c.n){ // document.*
        case 'createElement':return a[0]?.t===LIT?make(String(a[0].v).toLowerCase()):bail('dynamic tag')
        case 'createElementNS':return a[0]?.v==='http://www.w3.org/2000/svg'&&a[1]?.t===LIT?make(String(a[1].v),true):bail('namespace')
        case 'createDocumentFragment':return make('')
        case 'createTextNode':return a[0]?.t===LIT?lit(String(a[0].v)):dyn((g=>f=>String(g(f)))(val(a[0])))
        default:bail('document.'+c.n)}
      if(c.t===REF){const e=c.o,one=a[0]
        switch(c.n){
          case 'append':e.ch=[...e.ch,...kids(a)];return none
          case 'appendChild':if(!markup(one)&&one.t!==LIT)bail('appendChild');e.ch=[...e.ch,...kids([one])];return none
          case 'prepend':e.ch=[...kids(a),...e.ch];return none
          case 'replaceChildren':e.ch=kids(a);return none
          case 'setAttribute':return attr(e,low(e,one),a[1])
          case 'removeAttribute':e.at=new Map(e.at);e.at.delete(low(e,one));return none
          case 'classList.add':return cls(e,a,lit(true))
          case 'classList.remove':return cls(e,a,lit(false))
          case 'classList.toggle':return cls(e,[one],a[1])
          case 'addEventListener':return none
          default:bail('element.'+c.n)}}
      if(c.t===FREE)return c // only fails if the result is used for rendering
      if(c.t!==DYN)bail('call')
      if(MUTATES.test(c.n)&&!(c.o&&c.fresh&&/^(sort|reverse)$/.test(c.n)))bail(`.${c.n}() changes data`)
      const f0=a[0]
      if(f0?.t===FN&&c.o&&(f0.fx||f0.r||c.n==='forEach')){if(typeof f0.fx==='string')bail(f0.fx)
        if(c.n==='map'&&f0.r&&!f0.fx)return {t:LIST,f:c.o,n:f0.n,r:f0.r}
        if(c.n!=='forEach')bail('callback');for(const [e,r] of f0.fx||[])e.ch=[...e.ch,{t:LIST,f:c.o,n:f0.n,r}];return none}
      const g=a.map(lambda),[p]=g,{o,k}=c
      if(o)return Object.assign(dyn(!p?f=>{const r=o(f);return r[k(f)]()}:g.length===1?f=>{const r=o(f);return r[k(f)](p(f))}:f=>{const r=o(f);return r[k(f)](...g.map(e=>e(f)))}),{fresh:/^(slice|filter|map|concat|flat|split|sort|reverse|entries|keys|values)$/.test(c.n)})
      return {t:DYN,raw:c.c?.ssr,f:g.length===1?f=>c.f(f)(p(f)):f=>c.f(f)(...g.map(e=>e(f)))}},
    spread:v=>({t:SPREAD,v}),
    hold(){const n=slots++;return {t:DYN,f:f=>f[n],s:1,n}},
    opt:(l,p,r)=>{if(l.t===FREE)return l;const g=val(l),x=val(r),n=p.n;return dyn(f=>{const v=g(f);if(v==null)return undefined;f[n]=v;return x(f)})},
    bin:(o,l,r)=>l.t===FREE?l:r.t===FREE?r:dyn(((a,k)=>r.t!==LIT?B[o](a,val(r)):o==='==='?f=>a(f)===k:o==='+'?f=>a(f)+k:B[o](a,val(r)))(val(l),r.v)),
    un:(o,e)=>e.t===FREE?e:(g=>dyn(o==='!'?f=>!g(f):o==='-'?f=>-g(f):o==='+'?f=>+g(f):f=>typeof g(f)))(val(e)),
    if(c,A,B){const g=val(c),[x,y]=fork(g,A,B);return pick(g,x,y)},
    logic(o,l,R){const g=val(l),c=o==='??'?f=>g(f)!=null:g,and=o==='&&',[x,y]=fork(c,and?R:()=>l,and?()=>l:R),r=and?x:y
      return r.t===LIT||r.t===DYN&&!r.raw?dyn(B[o](g,val(r))):pick(c,x,y)},
    tpl:(s,e)=>{const g=e.map(val);const [a,z]=s,h=g[0];return !g.length?lit(a):dyn(g.length===1?f=>`${a}${h(f)}${z}`:f=>{let r=s[0];for(let i=0;i<g.length;i++)r+=g[i](f)+s[i+1];return r})},
    arr:a=>{const g=a.map(v=>val(v.t===SPREAD?v.v:v));return {...dyn(a.some(v=>v.t===SPREAD)?f=>g.flatMap((e,i)=>a[i].t===SPREAD?[...e(f)]:[e(f)]):f=>g.map(e=>e(f))),fresh:1}},
    obj:p=>{const g=p.map(([k,v])=>[k,val(v)]);return dyn(f=>{const r={};for(const [k,v] of g)r[k]=v(f);return r})}}
  const p=parse(fn.toString(),b)
  if(p.t!==FN||!p.r||!isEl(p.v))bail(p.fx||'does not return an element')
  const {r}=p,n=slots
  const out=(...a)=>{const f=new Array(n).fill(undefined);for(let i=0;i<3;i++)f[i]=a[i];return r(f)}
  return out}
