// Experimental, deliberately restricted DOM recipe parser. Not a JS parser.
// Trusted function source only. Whitespace, no escapes/comments/ASI.
const token = /\s*([A-Za-z_$][\w$]*|"[^"\\\r\n]*"|'[^'\\\r\n]*'|[(){},.;=])/y;
const tags = new Set(['ul', 'li', 'span', 'button', 'div', 'p', 'section', 'h1']);
const own = (o,k) => Object.hasOwn(o,k);
export function compile(fn, reduce, DOCUMENT = Symbol('document')) {
  const src = Function.prototype.toString.call(fn).trim();
  let i = 0, t;
  function next() {
    token.lastIndex = i;
    const m = token.exec(src);
    if (!m) { if (i === src.length) return t = undefined; throw Error('Unsupported token at '+i); }
    i = token.lastIndex; return t = m[1];
  }
  function eat(s) { if (t !== s) throw Error('Expected '+s+', got '+t); next(); }
  function id() { if (!t || !/^[A-Za-z_$]/.test(t)) throw Error('identifier'); const x=t; next(); return x; }
  function literal() { if (!t || !/^['"]/.test(t)) throw Error('literal'); const x=t.slice(1,-1); next(); return x; }
  next(); eat('function'); id(); eat('('); const documentId=id(); eat(','); const propsId=id(); eat(')'); eat('{');
  if (documentId===propsId) throw Error('duplicate parameters');
  const locals = new Map();
  locals.set(documentId,DOCUMENT);
  function node() { const n=locals.get(id()); if (!Number.isInteger(n)) throw Error('unknown node'); return n; }
  function value() {
    if (/^['"]/.test(t)) return {literal:literal()};
    eat(propsId); eat('.'); return {key:id()};
  }
  let n=0;
  while (t !== 'return') {
    if (t==='const') {
      next(); const name=id(); if (locals.has(name)||name===propsId) throw Error('duplicate binding');
      eat('='); if(locals.get(id())!==DOCUMENT) throw Error('document required'); eat('.'); eat('createElement'); eat('(');
      const tag=literal(); if (!tags.has(tag)) throw Error('unsupported tag'); eat(')'); eat(';');
      locals.set(name,n); reduce('createElement',n++,tag,DOCUMENT);
    } else {
      const target=node(); eat('.'); const op=id();
      switch(op) {
        case 'className': case 'textContent':
          eat('='); reduce(op,target,value()); eat(';'); break;
        case 'append': {
          eat('('); reduce(op,target,node()); while(t===',') { next(); reduce(op,target,node()); } eat(')'); eat(';'); break;
        }
        case 'addEventListener': {
          eat('('); const event=literal(); eat(','); const v=value(); if (!own(v,'key')) throw Error('callback must be a prop'); eat(')'); eat(';');
          reduce(op,target,event,v.key); break;
        }
        default: throw Error('unsupported method: '+op);
      }
    }
  }
  eat('return'); const root=node(); eat(';'); eat('}'); if(t!==undefined||i!==src.length) throw Error('trailing code');
  return reduce('return',root);
}

const textEscape=s=>s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const attrEscape=s=>s.replace(/[&"<>]/g,c=>({'&':'&amp;','"':'&quot;','<':'&lt;','>':'&gt;'}[c]));
const read=(v,p)=>own(v,'key')?p[v.key]:v.literal;
const validText=v=>typeof v==='string' && !/[\r\0]/.test(v);
function string(v,p) { const s=read(v,p); if (!validText(s)) throw Error('expected clean string data'); return s; }

// Lower statements to tree-order instructions. Reject mutation/reparenting.
export function plan(fn) {
  const nodes=[];
  return compile(fn,(op,i,a,b)=>{
    const node=nodes[i];
    switch(op) {
      case 'createElement': nodes.push({tag:a,cls:null,text:null,children:[],parent:-1,events:[]}); break;
      case 'className': if(node.cls!==null) throw Error('repeated attribute'); node.cls=a; break;
      case 'textContent': if(node.children.length||node.text!==null) throw Error('mixed or repeated text'); node.text=a; break;
      case 'append':
        if(node.text!==null||nodes[a].parent!==-1||a===i) throw Error('not a simple tree');
        nodes[a].parent=i; node.children.push(a); break;
      case 'addEventListener': node.events.push([a,b]); break;
      case 'return': {
        const tape=[], seen=new Set(), chunks=[];
        const staticPart=s=>{ if(typeof chunks.at(-1)==='string') chunks[chunks.length-1]+=s; else chunks.push(s); };
        const hole=(v,esc)=>{ if(own(v,'literal')) staticPart(esc(v.literal)); else chunks.push({key:v.key,esc}); };
        function visit(j) {
          if(seen.has(j)) throw Error('cycle'); seen.add(j); const n=nodes[j];
          tape.push(['open',n.tag,n.cls]); staticPart('<'+n.tag);
          if(n.cls){ staticPart(' class="'); hole(n.cls,attrEscape); staticPart('"'); }
          staticPart('>');
          if(n.text){ tape.push(['text',n.text]); hole(n.text,textEscape); }
          for(const [type,key] of n.events) tape.push(['on',type,key]);
          const children=n.children.map(visit);
          tape.push(['close',n.tag]); staticPart('</'+n.tag+'>');
          return {tag:n.tag,cls:n.cls,text:n.text,events:n.events,children};
        }
        if(node.parent!==-1) throw Error('root has parent'); const tree=visit(i);
        if(seen.size!==nodes.length) throw Error('unused node');
        return {tape,chunks,tree};
      }
    }
  });
}
export function renderSwitch(tape,p) {
  let html='';
  for(const [op,a,b] of tape) switch(op) {
    case 'open': html+='<'+a; if(b) html+=' class="'+attrEscape(string(b,p))+'"'; html+='>'; break;
    case 'text': html+=textEscape(string(a,p)); break;
    case 'close': html+='</'+a+'>'; break;
    case 'on': break;
  }
  return html;
}
export function renderChunks(chunks,p) {
  let html='';
  for(const c of chunks) html+=typeof c==='string'?c:c.esc(string(c,p));
  return html;
}
// Same plan, no prototype patches. Caller commits listeners only after all rows match.
export function claim(tape,root,p,pending) {
  let cursor=root,parent=null; const stack=[];
  const fail=()=>{throw Error('mismatch')};
  for(const [op,a,b] of tape) switch(op) {
    case 'open':
      if(!cursor||cursor.nodeType!==1||cursor.namespaceURI!=='http://www.w3.org/1999/xhtml'||cursor.localName!==a||
        cursor.attributes.length!==(b?1:0)||(b&&cursor.getAttribute('class')!==string(b,p))) fail();
      stack.push(parent,cursor.nextSibling); parent=cursor; cursor=parent.firstChild; break;
    case 'text': {
      const s=string(a,p); if(!s) break;
      if(!cursor||cursor.nodeType!==3||cursor.data!==s) fail(); cursor=cursor.nextSibling; break;
    }
    case 'on': if(typeof p[b]!=='function') fail(); else pending.push(parent,a,p[b]); break;
    case 'close': if(cursor!==null) fail(); cursor=stack.pop(); parent=stack.pop(); break;
  }
  return cursor;
}

// Superinstruction: one prevalidated element record for open, text, events, children, close.
export function claimFused(spec,el,p,pending) {
  const fail=()=>{throw Error('mismatch')};
  if(!el||el.nodeType!==1||el.namespaceURI!=='http://www.w3.org/1999/xhtml'||el.localName!==spec.tag||
    el.attributes.length!==(spec.cls?1:0)||(spec.cls&&el.getAttribute('class')!==string(spec.cls,p))) fail();
  let cursor=el.firstChild;
  if(spec.text) {
    const s=string(spec.text,p);
    if(s){if(!cursor||cursor.nodeType!==3||cursor.data!==s)fail();cursor=cursor.nextSibling;}
  }
  for(const [type,key] of spec.events){const fn=p[key];if(typeof fn!=='function')fail();pending.push(el,type,fn);}
  for(const child of spec.children)cursor=claimFused(child,cursor,p,pending);
  if(cursor!==null)fail();
  return el.nextSibling;
}
