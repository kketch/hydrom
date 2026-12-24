// Run: npm run example, then open http://localhost:3000
// Disable JavaScript in the browser to see that the server HTML is complete.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToHTML } from 'hydrom/server';
import { effectScope } from 'hydrom/signals';
import { Counter } from './counter.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const port = Number(process.env.PORT) || 3000;

function page() {
  const props = { start: 5 };
  const html = renderToHTML(Counter, { props, scope: effectScope });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>hydrom counter</title>
<script type="importmap">{"imports":{
  "hydrom/signals":"/src/signals.js",
  "alien-signals":"/node_modules/alien-signals/esm/index.mjs"}}</script>
</head><body>
<div id="app">${html}</div>
<script id="props" type="application/json">${JSON.stringify(props).replace(/</g, '\\u003c')}</script>
<script type="module" src="/examples/counter/client.js"></script>
</body></html>`;
}

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  if (pathname === '/') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return response.end(page());
  }
  const file = normalize(join(root, pathname));
  if (!file.startsWith(root) || !/^(src|examples|node_modules[\\/]alien-signals)[\\/]/.test(file.slice(root.length))) {
    response.writeHead(404); return response.end();
  }
  try {
    const body = await readFile(file);
    response.writeHead(200, { 'content-type': /\.m?js$/.test(extname(file)) ? 'text/javascript' : 'application/octet-stream' });
    response.end(body);
  } catch { response.writeHead(404); response.end(); }
}).listen(port, () => console.log(`http://localhost:${port}`));
