// SPDX-License-Identifier: MIT
// What both tiers agree on: escaping, class tokens, and which properties become attributes.
export class Bail extends Error{}
export const bail=m=>{throw new Bail(m)}
const set=s=>new Set(s.split(' '))
export const VOIDS=set('area base br col embed hr img input link meta source track wbr')
export const RAWS=set('script style xmp iframe noembed noframes plaintext template')
const M={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\xA0':'&nbsp;'},T=/[&<>\xA0]/,A=/[&<>"\xA0]/
export const esc=v=>{if(typeof v!=='string'){if(typeof v==='number')return ''+v;if(v?.nodeType)bail('node used as data');v=String(v)}return T.test(v)?v.replace(/[&<>\xA0]/g,c=>M[c]):v}
export const escA=v=>{v=String(v);return A.test(v)?v.replace(/[&<>"\xA0]/g,c=>M[c]):v}
export const NO=Symbol() // attribute not present
// classList on a string: on = true add, false remove, undefined toggle
export const tok=(old,n,on)=>{n=String(n);if(!n||/[\t\n\f\r ]/.test(n))throw SyntaxError('bad class '+n)
  const s=new Set((old===NO?'':String(old)).split(/[\t\n\f\r ]+/).filter(Boolean));(on??!s.has(n))?s.add(n):s.delete(n);return old===NO&&!s.size?NO:[...s].join(' ')}
// property: attribute, then the tags it exists on (none = every element)
const F='input button select textarea fieldset'
const PROPS=Object.fromEntries(Object.entries({className:'class',id:'id',title:'title',lang:'lang',slot:'slot',href:'href a link area base',src:'src img input iframe source video audio embed track',
  alt:'alt img input area',name:`name ${F} form meta iframe a output`,type:'type input button a link source ol',htmlFor:'for label',rel:'rel a link area',target:'target a area form base',
  placeholder:'placeholder input textarea',value:'value option button',content:'content meta',srcset:'srcset img source',hidden:'hidden',disabled:`disabled ${F} option optgroup`,
  required:'required input select textarea',readOnly:'readonly input textarea',multiple:'multiple input select',autofocus:'autofocus'}).map(([p,v])=>{const [a,...t]=v.split(' ');return [p,{a,t:t.length&&new Set(t),b:/^(hidden|disabled|required|readOnly|multiple|autofocus)$/.test(p)}]}))
export const prop=(tag,p)=>{const x=Object.hasOwn(PROPS,p)&&PROPS[p];return x&&(!x.t||x.t.has(tag))?x:bail(`<${tag}>.${p} is not supported`)}
export const props=Object.keys(PROPS)
export const data=n=>'data-'+n.slice(8).replace(/[A-Z]/g,c=>'-'+c.toLowerCase())
