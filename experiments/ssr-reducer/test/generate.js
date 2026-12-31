export const DATA=[
 {id:0,title:'Salt & <Pepper> "x"',sold:false,price:9.5,tags:[],items:[],maybe:null},
 {id:1,title:'',sold:true,price:0,tags:['a'],items:[{name:'n1',on:true,n:1}],maybe:{x:'q',deep:{y:2}}},
 {id:7,title:'é\u00a0 ü',sold:true,price:-3,tags:['new','b&w','<c>'],items:[{name:'<n>',on:false,n:0},{name:'m "q"',on:true,n:5}],maybe:{x:0,deep:null}},
 {id:42,title:'plain',sold:false,price:1e3,tags:['z','new'],items:[{name:'k',on:true,n:2},{name:'',on:true,n:3},{name:'w',on:false,n:9}]}]
export const gen=seed=>{
  let s=seed*2654435761>>>0;const rnd=()=>{s^=s<<13;s>>>=0;s^=s>>>17;s^=s<<5;s>>>=0;return s/2**32}
  const r=n=>rnd()*n|0,pick=a=>a[r(a.length)],ch=p=>rnd()<p;let uid=0;const id=p=>p+uid++
  const TAG=['div','p','span','ul','li','a','b','button','img','section']
  const str=c=>pick(c.s),num=c=>pick(c.n),bool=c=>pick([...c.b,`${num(c)}>${r(5)}`,`!${pick(c.b)}`,`${str(c)}==='new'`,`${pick(c.b)}&&${num(c)}<3`,`${num(c)}%2===0||${pick(c.b)}`])
  const val=(c,d=0)=>d>2?str(c):pick([()=>str(c),()=>str(c),()=>num(c),()=>`'${pick(['x','a b','&lt','<i>','it\\\'s'])}'`,()=>'`p${'+val(c,d+1)+'}-${'+num(c)+'}`',()=>`(${bool(c)}?${val(c,d+1)}:${val(c,d+1)})`,()=>`${str(c)}+${num(c)}*2-1`.replace(/\+(.*)$/,'+($1)'),
    ()=>`d.maybe?.x`,()=>`d.maybe?.deep?.y`,()=>`(d.maybe?.x??${str(c)})`,()=>`d.tags.filter(t=>t!=='new').join(', ')`,()=>`d.tags.map((t,i)=>t+i).join()`,()=>`d.items.filter(({on})=>on).length`,()=>`Math.max(${num(c)},2)`,()=>`String(${val(c,d+1)}).toUpperCase()`,()=>`typeof ${str(c)}`,()=>`(${str(c)}||${val(c,d+1)})`,()=>`d.price.toFixed(2)`,()=>`Object.entries({a:${num(c)},b:2}).map(([k,v])=>k+v).join('|')`])()
  const el=(c,o)=>{const v=id('e');o.push(`const ${v} = document.createElement('${pick(TAG)}')`);c.e.push(v);c.own.add(v);if(ch(.7))eff(c,o,v);if(ch(.4))eff(c,o,v);return v}
  const kid=(c,o)=>pick([()=>val(c),()=>val(c),()=>{const e=el(c,o);c.own.delete(e);return e},()=>{const e=el(c,o);c.own.delete(e);return `${bool(c)} ? ${e} : ${pick(["''",val(c)])}`},
    ()=>{const a=el(c,o),b=el(c,o);c.own.delete(a);c.own.delete(b);return `${bool(c)} ? ${a} : ${b}`},()=>{const e=el(c,o);c.own.delete(e);return `${pick(c.b)} && ${e}`},()=>list(c),()=>`...d.tags`,()=>`document.createTextNode(${val(c)})`])()
  const child=c=>({e:[...c.e],own:new Set,s:[...c.s],n:[...c.n],b:[...c.b],l:[...c.l],d:c.d+1})
  const list=c=>{if(c.d>2)return val(c);const k=child(c),o=[],ob=ch(.5);let p
    if(ob){p=pick(['it','{name,on,n=4}','(it,i)']);if(p[0]==='{'){k.s.push('name');k.b.push('on');k.n.push('n')}else{k.s.push('it.name');k.b.push('it.on');k.n.push('it.n')}if(p.includes('i)'))k.n.push('i')}
    else{p=pick(['t','(t,i)']);k.s.push('t');if(p!=='t')k.n.push('i')}
    if(p[0]==='{')p=`(${p})`
    const v=el(k,o);stmts(k,o,r(3));if(!k.own.has(v))return val(c)
    if(ch(.25)){const w=el(k,o);o.push(`if(${bool(k)}) return ${w}`)}
    return `...d.${ob?'items':'tags'}.map(${p}=>{${o.join('\n')}\nreturn ${v}})`}
  const eff=(c,o,e)=>o.push(pick([()=>`${e}.append(${[...Array(1+r(3))].map(()=>kid(c,o)).join(', ')})`,()=>`${e}.append(${kid(c,o)})`,()=>`${e}.prepend(${kid(c,o)})`,()=>`${e}.textContent = ${val(c)}`,()=>`${e}.className = ${val(c)}`,()=>`${e}.id = ${val(c)}`,
    ()=>`${e}.title += ${val(c)}`,()=>`${e}.setAttribute('data-k', ${val(c)})`,()=>`${e}.hidden = ${bool(c)}`,()=>`${e}.classList.add('k${r(3)}')`,()=>`${e}.classList.toggle('t${r(3)}', ${bool(c)})`,()=>`${e}.classList.remove('k1')`,()=>`${e}.dataset.fooBar = ${val(c)}`,()=>`${e}.removeAttribute('title')`,
    ()=>`${e}.onclick = async ev => { if (ev.x) await go(/[}"]/.test(ev), \`\${ {a:1}.a }}\`); ${e}.className = 'no' }`,()=>`${e}.addEventListener('click', () => ${e}.append('no'), {once: true})`,()=>`${e}.append(${e}.className, ${e}.id)`])())
  const block=c=>{const k=child(c),o=[];k.l=c.l;stmts(k,o,1+r(3));return `{${o.join('\n')}}`}
  const stmts=(c,o,n)=>{while(n--)pick([()=>eff(c,o,pick(c.e)),()=>eff(c,o,pick(c.e)),()=>eff(c,o,pick(c.e)),()=>{const e=el(c,o),t=pick(c.e.filter(x=>x!==e));if(t&&c.own.delete(e)&&(!c.up?.[e]))o.push(`${t}.append(${e})`)},
    ()=>{const v=id('v');o.push(`const ${v} = ${val(c)}`);c.s.push(`String(${v})`)},()=>{const v=id('l');o.push(`let ${v} = ${val(c)}`);c.l.push(v);c.s.push(`String(${v})`)},()=>c.l.length&&o.push(`${pick(c.l)} ${pick(['=','+='])} ${val(c)}`),
    ()=>c.d<3&&o.push(`if (${bool(c)}) ${block(c)}${ch(.5)?` else ${block(c)}`:''}`),()=>c.d<3&&o.push(`if (d.maybe) {const m = d.maybe.x; ${pick(c.e)}.append(m)}`),
    ()=>{if(c.d>2)return;const k=child(c),b=[];k.l=[];k.s.push('t');stmts(k,b,1+r(3));o.push(ch(.5)?`for (const t of d.tags) {${b.join('\n')}}`:`d.tags.forEach(t => {${b.join('\n')}})`)},
    ()=>o.push(`${pick(c.b)} && ${pick(c.e)}.append(${val(c)})`)])()}
  const c={e:[],own:new Set,s:['d.title','d.nope','d.tags[0]'],n:['d.id','d.price','d.tags.length'],b:['d.sold','d.maybe','d.tags.length'],l:[],d:0},o=[]
  const root=el(c,o);stmts(c,o,2+r(6));if(ch(.15)){const x=id('x');o.push(`if (${bool(c)}) { const ${x} = document.createElement('i'); return ${x} }`);stmts(c,o,r(3))}
  return `d => {\n${o.join('\n')}\nreturn ${root}\n}`}
