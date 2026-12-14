// Layout check: node check-layout.mjs [--shots DIR] (exit 1 on any overflow).
// Opens every page in headless Chrome (DevTools protocol, no packages) at 320, 390 and 1440 wide, in light and dark,
// and fails if the page scrolls sideways or any element ends past the right edge. --shots saves full-page PNGs.
// Done signal: the OK/FAIL line. Deadline: 20 s per page view; Chrome is always stopped.
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), "docs");
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const WIDTHS = [320, 390, 1440];
const SCHEMES = ['light', 'dark'];
const shotsAt = process.argv.indexOf('--shots');
const shots = shotsAt > 0 ? process.argv[shotsAt + 1] : null;
// 404.html uses root paths (it is served at any address), so it is checked through the same pages only.
const pages = readdirSync(root).filter((f) => f.endsWith('.html') && f !== '404.html');

const profile = mkdtempSync(join(tmpdir(), 'figapp-layout-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars',
  `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
const stop = () => { chrome.kill(); try { rmSync(profile, { recursive: true, force: true }); } catch { /* gone */ } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const deadline = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`deadline: ${what}`); })]);

async function main() {
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  if (!existsSync(portFile)) throw new Error('Chrome did not start');
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const waiting = new Map(); const events = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } else events.push(d.method); };
  const send = (method, params = {}) => new Promise((r, j) => { const n = ++id; waiting.set(n, (d) => d.error ? j(new Error(d.error.message)) : r(d.result)); ws.send(JSON.stringify({ id: n, method, params })); });
  await send('Page.enable');

  const problems = [];
  for (const page of pages) for (const width of WIDTHS) for (const scheme of SCHEMES) {
    const view = `${page} @${width} ${scheme}`;
    await deadline((async () => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      events.length = 0;
      await send('Page.navigate', { url: pathToFileURL(join(root, page)).href });
      while (!events.includes('Page.loadEventFired')) await sleep(50);
      const { result } = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
        const w = document.documentElement.clientWidth, out = [];
        if (document.documentElement.scrollWidth > w) out.push('page scrolls sideways (' + document.documentElement.scrollWidth + ' > ' + w + ')');
        for (const el of document.querySelectorAll('body *')) {
          const r = el.getBoundingClientRect();
          if (r.width && r.right > w + 0.5 && getComputedStyle(el).position !== 'absolute') out.push(el.tagName.toLowerCase() + '.' + el.className + ' ends at ' + Math.round(r.right));
        }
        return out.slice(0, 5);
      })()` });
      for (const p of result.value) problems.push(`${view}: ${p}`);
      if (shots) {
        const { cssContentSize } = await send('Page.getLayoutMetrics');
        const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true,
          clip: { x: 0, y: 0, width, height: Math.ceil(cssContentSize.height), scale: 1 } });
        writeFileSync(join(shots, `${page.replace('.html', '')}-${width}-${scheme}.png`), Buffer.from(shot.data, 'base64'));
      }
    })(), 20000, view);
  }
  ws.close();
  if (problems.length) { console.error(problems.join('\n')); console.error(`FAIL: ${problems.length} overflow(s)`); return 1; }
  console.log(`OK: ${pages.length} pages x ${WIDTHS.join('/')} x light/dark, no overflow`);
  return 0;
}

main().then((code) => { stop(); process.exit(code); }, (e) => { stop(); console.error(`FAIL: ${e.message}`); process.exit(1); });
