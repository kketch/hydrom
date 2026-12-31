// Random components: Chromium's outerHTML is the truth for the small DOM and the reducer.
// Run: node experiments/ssr-reducer/test/fuzz.js [programs] [first seed]   (CHROME_PATH selects an installed Chrome)
import {gen,DATA} from './generate.js';import {reduce} from '../reduce.js';import {document} from '../dom.js';import {launchBrowser} from '../../../test/helpers/browser.js'
const esbuild=await import('esbuild').catch(()=>null)
if(!esbuild)console.log('esbuild is not installed: minified sources are NOT checked')
const N=+process.argv[2]||2000,from=+process.argv[3]||1
const br=await launchBrowser(),pg=await br.newPage();const srcs=[]
for(let i=from;i<from+N;i++){const s=gen(i);try{(0,eval)('('+s+')');srcs.push([i,s])}catch{}}
const truth=[];for(let i=0;i<srcs.length;i+=500)truth.push(...await pg.evaluate(([S,D])=>S.map(s=>{const f=(0,eval)('('+s+')');return D.map(d=>{try{return f(d).outerHTML}catch(e){return 'THROW'}})}),[srcs.slice(i,i+500).map(x=>x[1]),DATA]))
await br.close()
const min=s=>(0,eval)('('+esbuild.transformSync('x='+s,{minify:true}).code.replace(/^x=/,'').replace(/;\s*$/,'')+')')
const norm=h=>h.replace(/<(\w+)((?: [\w-]+="[^"]*")+)/g,(_,t,a)=>'<'+t+a.match(/ [\w-]+="[^"]*"/g).sort().join(''))
const run=(f,d,html)=>{try{const x=f(d);return norm(html?x.outerHTML:x)}catch(e){return 'THROW'}}
globalThis.document=document
const st={programs:srcs.length,renders:0,threw:0,reduced:0,minReduced:0,domBad:0,redBad:0,minBad:0},why={},wx={},ex={}
srcs.forEach(([seed,s],i)=>{const f=(0,eval)('('+s+')'),T=truth[i].map(norm)
  let r,m;try{r=reduce(f);st.reduced++}catch(e){const w=e.message.replace(/(\D\d\d+|\bl\d+)/g,'#');why[w]=(why[w]||0)+1;if(!(w in wx)||s.length<wx[w].length)wx[w]=s}
  if(esbuild)try{m=reduce(min(s));st.minReduced++}catch(e){const w='min: '+e.message.replace(/(\D\d\d+|\bl\d+)/g,'#').replace(/^\w is/,'x is');why[w]=(why[w]||0)+1;if(!(w in wx)||s.length<wx[w].length)wx[w]=min(s)+''}
  DATA.forEach((d,j)=>{st.renders++;if(T[j]==='THROW')st.threw++
    for(const [k,g] of [['domBad',run(f,d,1)],['redBad',r&&run(r,d)],['minBad',m&&run(m,d)]])if(g!==undefined&&g!==T[j]&&!(T[j]==='THROW'&&k!=='domBad')){st[k]++;if(!ex[k]||s.length<ex[k][1].length)ex[k]=[seed,s,j,T[j],g]}})})
console.log(st);console.log(Object.entries(why).sort((a,b)=>b[1]-a[1]).slice(0,20));if(process.argv[4])console.log(wx);for(const k in ex)console.log('\n==',k,ex[k].join('\n--'))
process.exitCode=st.domBad||st.redBad||st.minBad?1:0
