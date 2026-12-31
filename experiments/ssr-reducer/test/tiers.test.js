// Run: node --test experiments/ssr-reducer/test/tiers.test.js
import test from 'node:test';import assert from 'node:assert/strict'
import {ssr} from '../ssr.js';import {card,data,hand} from './card.js'

test('tiers, composition, fallbacks and errors', async () => {
const c=ssr(card);for(let i=0;i<99;i++)assert.equal(c(data[i%64]),hand(data[i%64]));assert(!c.ready);c(data[0]);assert(c.ready);await c.ready;assert(!c.why);for(const d of data)assert.equal(c(d),hand(d))
// composition, every tier combination
const badgeFn=d=>{const b=document.createElement('i');b.textContent=d.title;return b}
for(const [ph,ch] of [[1e9,1e9],[1,1e9],[1e9,1],[1,1]]){const badge=ssr(badgeFn,{},ch);badge(data[0]);await badge.ready
  const page=ssr(d=>{const e=document.createElement('p');e.append(badge(d),'x');return e},{badge},ph);page(data[0]);await page.ready;assert(!page.why,page.why)
  assert.equal(page(data[5]),'<p><i>Salt &amp; &lt;Pepper&gt; 5</i>x</p>')}
// an unpassed outer variable: still correct, reason exposed
const v=ssr(d=>{const e=document.createElement('p');e.textContent=d.id+data.length;return e},{},1);v(data[1]);await v.ready;assert.equal(v(data[1]),'<p>65</p>')
// helper returning a node: only discovered at run time
const mk=d=>{const b=document.createElement('u');b.append(d.id);return b}
const w=ssr(d=>{const e=document.createElement('p');e.append(mk(d));return e},{mk},1);w(data[1]);await w.ready;assert.equal(w(data[1]),'<p><u>1</u></p>');assert.equal(w(data[2]),'<p><u>2</u></p>')
// user errors surface, and do not demote the component
const u=ssr(d=>{const e=document.createElement('p');e.append(d.a.b);return e},{},1);u({a:{b:1}});await u.ready;assert.throws(()=>u({}),TypeError);assert.equal(u({a:{b:2}}),'<p>2</p>')
// unsupported DOM is loud
for(const f of [d=>{const e=document.createElement('p');e.style.color='red';return e},d=>{const e=document.createElement('div');e.href='x';return e},d=>{const e=document.createElement('input');e.checked=true;return e}])assert.throws(()=>ssr(f)({}),/not supported/)
assert.equal(typeof globalThis.document,'undefined')
})
