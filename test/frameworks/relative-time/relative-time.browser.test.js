// GitHub's <relative-time> custom element in a real browser. Node renders the
// component with hydrom, the element's shadow roots included, as Declarative
// Shadow DOM. Chromium shows the dates before any script. Then the page loads
// the unmodified @github/relative-time-element package and hydrates the
// component with the same code. Both orders are tested.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { renderToString } from 'hydrom';
import { document as serverDocument } from './server-dom.js';
import { startServer, launchBrowser, openPage } from '../../helpers/browser.js';
import { CommitList, sampleCommits } from './commit-list.js';

const props = { commits: sampleCommits };
let server, browser;

const page = html => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>relative-time + hydrom</title>
<script type="importmap">{"imports":{
  "hydrom":"/src/index.js",
  "@github/relative-time-element":"/node_modules/@github/relative-time-element/dist/index.js"}}</script>
</head><body><div id="app">${html}</div>
<script type="module">
  import { hydrate } from 'hydrom';
  import { CommitList } from '/test/frameworks/relative-time/commit-list.js';
  window.runDefine = () => import('@github/relative-time-element');
  window.runHydration = () => { window.handle = hydrate(document.querySelector('#app > section'), CommitList, ${JSON.stringify(props)}); window.strategy = window.handle.strategy; };
  window.ready = true;
</script></body></html>`;

before(async () => {
  const html = renderToString(CommitList, { document: serverDocument, props });
  server = await startServer(new Map([['/commits', () => page(html)]]));
  browser = await launchBrowser();
});
after(async () => { await browser?.close(); await server?.close(); });

const texts = tab => tab.evaluate(() => [...document.querySelectorAll('relative-time')].map(time => time.shadowRoot?.textContent));
const tag = tab => tab.evaluate(() => {
  document.querySelectorAll('#app *').forEach((node, i) => { node.__tag = `app${i}`; });
  document.querySelectorAll('relative-time').forEach((time, i) => {
    time.shadowRoot.__tag = `shadow${i}`;
    time.shadowRoot.firstChild.__tag = `span${i}`;
  });
});
const untouched = tab => tab.evaluate(() => ({
  app: [...document.querySelectorAll('#app *')].every((node, i) => node.__tag === `app${i}`),
  shadows: [...document.querySelectorAll('relative-time')].every((time, i) =>
    time.shadowRoot.__tag === `shadow${i}` && time.shadowRoot.firstChild.__tag === `span${i}`)
}));

for (const order of [['runDefine', 'runHydration'], ['runHydration', 'runDefine']]) {
  test(`server-rendered <relative-time>, then ${order[0] === 'runDefine' ? 'element defined, then hydrated' : 'hydrated, then element defined'}`, async () => {
    const { page: tab, errors, close } = await openPage(browser, server.origin + '/commits');
    try {
      // Before any script: the dates are on the page, inside real shadow roots.
      assert.equal(await tab.evaluate(() => !!customElements.get('relative-time')), false);
      assert.deepEqual(await texts(tab), ['December 24, 2026', 'December 24, 2026', 'December 23, 2026']);

      await tag(tab);
      for (const step of order) await tab.evaluate(name => window[name](), step);
      await tab.waitForFunction(() => document.querySelector('relative-time') instanceof customElements.get('relative-time'));
      assert.equal(await tab.evaluate(() => window.strategy), 'incremental');
      assert.deepEqual(await untouched(tab), { app: true, shadows: true }, 'app nodes, shadow roots and spans are the server ones');
      assert.deepEqual(await texts(tab), ['December 24, 2026', 'December 24, 2026', 'December 23, 2026']);

      // A real click on the hydrated button changes the elements' time zone.
      await tab.locator('button.zone').click();
      await tab.waitForFunction(() => document.querySelector('relative-time').shadowRoot.textContent === 'December 25, 2026');
      assert.deepEqual(await texts(tab), ['December 25, 2026', 'December 24, 2026', 'December 24, 2026']);
      assert.equal(await tab.locator('button.zone').textContent(), 'Times in Asia/Tokyo');
      await tab.waitForFunction(() => /^Updated \d+ times$/.test(document.querySelector('output').textContent));
      assert.deepEqual(await untouched(tab), { app: true, shadows: true }, 'the element redrew its server span');

      await tab.locator('button.zone').click();
      await tab.waitForFunction(() => document.querySelector('relative-time').shadowRoot.textContent === 'December 24, 2026');
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  });
}
