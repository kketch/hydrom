// SPDX-License-Identifier: MIT
// Streaming parser: no tokens array, no AST. Calls the consumer `b` as it reads; branches are passed as thunks.
// Input comes from fn.toString(), so it is already valid JS: anything not understood throws Bail.
import {bail} from './html.js'
const P={'??':1,'||':2,'&&':3,'===':7,'!==':7,'==':7,'!=':7,'<':8,'>':8,'<=':8,'>=':8,'+':10,'-':10,'*':11,'/':11,'%':11}
const RE=/\s*(?:\/\/.*\s*|\/\*[^]*?\*\/\s*)*(?:(\d[\w.]*)|([A-Za-z_$][\w$]*)|("(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*')|(=>|\.\.\.|\?\.(?!\d)|\?\?|&&|\|\||[=!]==?|[<>]=?|[^]))?/y
const ASSIGN=/\s*([-+*\/])?=(?![=>])/y,REGEX=/(?:[^\\\/[\n]|\\.|\[(?:[^\]\\]|\\.)*\])+\/\w*/y
const KW=/^(?:typeof|new|function|await|yield|class|this|void|delete|async|in|instanceof|if|else|for|while|do|switch|case|default|try|catch|finally|throw|return|let|const|var|super|import|debugger|break|continue|with|arguments)$/
const ESC={n:'\n',t:'\t',r:'\r'}
const cook=s=>s.replace(/\\(?:x([\da-f]{2})|u([\da-f]{4})|([^]))/gi,(_,x,u,c)=>x||u?String.fromCharCode(parseInt(x||u,16)):/[xu0-9bfv\n\r]/.test(c)?bail('escape \\'+c):ESC[c]??c)
export function parse(src,b){
  let i=0,k,t,loop=false // k: 1 number 2 name 3 string 4 punctuation 0 end
  const next=()=>{RE.lastIndex=i;const m=RE.exec(src);i=RE.lastIndex;k=m[1]?1:m[2]?2:m[3]?3:m[4]?4:0;t=m[k]||''}
  const is=c=>k===4&&t===c, eat=c=>is(c)&&(next(),true), word=w=>k===2&&t===w&&(next(),true)
  const need=c=>eat(c)||bail(`expected ${c}, got ${t||'end'} at ${i}`)
  const mark=()=>{const a=i,b=k,c=t;return ()=>{i=a;k=b;t=c}}
  const list=(end,f)=>{const a=[];while(!is(end)){a.push(f(a.length));if(!eat(','))break}need(end);return a}
  const name=()=>{if(k!==2||KW.test(t))bail('name expected, got '+t);const n=t;next();return n}
  // from an opening bracket to its closing one, without looking inside
  const skip=()=>{for(let d=0,p='';;next()){k||bail('unbalanced')
    if(is('`')){for(let c;(c=src[i++])!=='`';){if(c==='\\')i++;else if(c==='$'&&src[i]==='{'){next();skip()}else c??bail('template')}p=')'}
    else{if(is('/')&&(!/[\w$)\]}"']$/.test(p)||KW.test(p)&&p!=='this')){REGEX.lastIndex=i;REGEX.test(src)||bail('regex');i=REGEX.lastIndex}
      if(k===4){if('([{'.includes(t))d++;else if(')]}'.includes(t)&&!--d)return}
      p=t}}}
  const tpl=()=>{const s=[],e=[];let q='';for(;;){const c=src[i++]
    if(c==='`'){s.push(cook(q));next();return b.tpl(s,e)}
    if(c==='\\')q+=c+src[i++]
    else if(c==='$'&&src[i]==='{'){i++;s.push(cook(q));q='';next();e.push(seq());is('}')||bail('template')}
    else q+=c}}
  // name, {a, b: c, d = 1} or [a, b], given the value it binds to
  const bind=v=>{const put=(n,x)=>b.decl(n,eat('=')?b.if(b.bin('===',x,b.lit(undefined)),()=>one(),()=>x):x)
    if(eat('{')){v=b.slot(v);list('}',()=>{const n=name();put(eat(':')?name():n,b.get(v,n))})}
    else if(eat('[')){v=b.slot(v);list(']',j=>put(name(),b.idx(v,b.lit(j))))}
    else put(name(),v)}
  const pass=()=>{if(is('{')||is('['))skip();next()}
  const step=top=>{ // one statement; returns a value only if it always returns
    if(eat(';'))return
    if(word('const')||word('let')){do{const s=mark();pass();if(eat('=')){const v=one(),e=mark();s();bindTo(v);e()}else{s();b.decl(name(),b.lit(undefined))}}while(eat(','));eat(';')}
    else if(word('return')){loop&&bail('return in loop');const v=is(';')||is('}')?b.none:seq();eat(';');return v}
    else if(word('if')){need('(');const c=seq();need(')');let x,y
      const r=b.if(c,()=>x=block(),()=>{if(word('else'))y=block();if(x&&!y){top||bail('return');y=rest()||bail('return')}return y})
      if(y)return x?r:bail('return in else')}
    else if(word('for')){need('(');word('const')||word('let')||bail('for');const s=mark();pass();word('of')||bail('for');const v=expr(0);need(')');const e=mark()
      b.enter();const p=b.param(0),l=loop;loop=true;s();bindTo(p);e();block();loop=l;b.stmt(b.call(b.get(v,'forEach'),[b.leave(b.none)]))}
    else{b.stmt(seq());eat(';')}}
  const bindTo=v=>{ // a declaration's own "= value" was already read, so stop before it
    if(is('{')||is('['))bind(v);else b.decl(name(),v)}
  const rest=()=>{while(!is('}')){if(eat(';'))continue;const r=step(true);if(r)return is('}')?r:bail('code after return')}}
  const block=()=>{if(!eat('{'))return step(false);const e=b.open(),r=rest();e();next();return r}
  const body=params=>{const l=loop;loop=false;b.enter();params();need('=>');const v=inner();loop=l;return v}
  const inner=()=>{if(!eat('{'))return b.leave(one());const v=b.leave(rest()||b.none);next();return v}
  const params=end=>()=>end?list(end,j=>bind(b.param(j))):b.decl(name(),b.param(0))
  // event handlers never run here, so their body can be any JS at all
  const inert=()=>{const s=mark();word('async')
    if(word('function')){while(!is('('))next();skip();next();skip();next();return b.none}
    if(is('('))skip()
    next();if(eat('=>')&&is('{')){skip();next();return b.none}
    s();return one()}
  const one=()=>{ // one expression or assignment
    ASSIGN.lastIndex=i;const m=k===2&&ASSIGN.exec(src)
    if(m){const n=name();if(m[1])next();next();const r=one();b.assign(n,m[1]?b.bin(m[1],b.id(n),r):r);return b.none}
    const v=expr(0)
    if(eat('='))return b.set(v,b.inert(v)?inert():one())
    if(k===4&&src[i]==='='&&'+-*/'.includes(t)){const o=t;next();next();return b.set(v,b.bin(o,v,one()))}
    return v}
  const seq=()=>{for(;;){const v=one();if(!eat(','))return v;b.stmt(v)}}
  const atom=()=>{const v=t
    if(k===1){next();return Number.isNaN(+v)?bail('number '+v):b.lit(+v)}
    if(k===3){next();return b.lit(cook(v.slice(1,-1)))}
    if(k===2){if(word('typeof'))return b.un('typeof',expr(13));if(KW.test(v))bail('unsupported '+v)
      const s=mark();next();if(is('=>')){s();return body(params())}
      return v==='true'||v==='false'?b.lit(v==='true'):v==='null'?b.lit(null):v==='undefined'?b.lit(undefined):b.id(v)}
    if(v==='`')return tpl()
    if(v==='('){const s=mark();skip();next();const a=is('=>');s();next();if(a)return body(params(')'));const e=seq();need(')');return e}
    if(eat('['))return b.arr(list(']',()=>eat('...')?b.spread(one()):one()))
    if(eat('{'))return b.obj(list('}',()=>{const s=k===3,n=s?cook(t.slice(1,-1)):t;s||k===2||bail('key '+t);n==='__proto__'&&bail(n);next();return [n,eat(':')?one():b.id(n)]}))
    if(v==='!'||v==='-'||v==='+'){next();return b.un(v,expr(13))}
    bail(`unsupported ${v||'end'} at ${i}`)}
  const chain=l=>{for(;;){
    if(eat('.')){k===2||bail('member');const n=t;next();l=b.get(l,n)}
    else if(eat('[')){const e=seq();need(']');l=b.idx(l,e)}
    else if(eat('(')){const h=b.inert(l);l=b.call(l,list(')',()=>eat('...')?b.spread(one()):h?inert():one()))}
    else if(eat('?.')){const n=t,c=k===2,p=b.hold(l);if(c)next();else is('[')||bail('?.(');return b.opt(l,p,chain(c?b.get(p,n):p))}
    else return is('`')?bail('tagged template'):l}}
  const expr=min=>{let l=chain(atom())
    for(;;){
      if(k===4&&P[t]>min&&src[i]!=='='){const o=t,p=P[o];next();l=p<4?b.logic(o,l,()=>expr(p)):b.bin(o,l,expr(p))}
      else if(min===0&&eat('?'))l=b.if(l,()=>{const y=one();need(':');return y},one)
      else return l}}
  next();let v
  if(word('function')){if(k===2)next();need('(');b.enter();params(')')();need('{');v=b.leave(rest()||b.none);next()}
  else v=atom()
  return k?bail('trailing '+t):v
}
