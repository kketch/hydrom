// Shared by the browser tests: a static file server for the repository, plus
// HTML routes, and a Chromium launcher (CHROME_PATH selects an installed Chrome).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css' };

export async function startServer(routes = new Map()) {
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname === '/favicon.ico') { response.writeHead(204); return response.end(); }
    if (routes.has(pathname)) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return response.end(routes.get(pathname)());
    }
    const file = normalize(join(ROOT, pathname));
    if (!file.startsWith(ROOT)) { response.writeHead(403); return response.end(); }
    try {
      const body = await readFile(file);
      response.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
      response.end(body);
    } catch {
      response.writeHead(404); response.end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => server.close(resolve))
  };
}

export const launchBrowser = () => chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
  : {});

/** Open a page, collect page errors and console errors, wait for window.ready. */
export async function openPage(browser, url) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.ready === true);
  return { page, errors, close: () => context.close() };
}

// Import-map entries for an npm package and its dependencies, so the browser
// loads the same unbundled ES modules that Node uses.
import { readFileSync } from 'node:fs';
export function importMapFor(name, imports = {}) {
  if (imports[name]) return imports;
  const dir = join(ROOT, 'node_modules', name);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const entry = typeof pkg.exports === 'string' ? pkg.exports
    : pkg.exports?.['.']?.import ?? pkg.exports?.['.']?.default ?? pkg.exports?.import ?? pkg.exports?.default ?? pkg.module ?? pkg.main;
  imports[name] = `/node_modules/${name}/${String(entry).replace(/^\.\//, '')}`;
  for (const dependency of Object.keys(pkg.dependencies || {})) importMapFor(dependency, imports);
  return imports;
}
