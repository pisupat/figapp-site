// Site check: node check-links.mjs (exit 1 on any problem).
// Every internal link, src and #anchor resolves; tags balance; the shared footer is on every page;
// no {{PLACEHOLDER}} is left; no filler text.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), "docs");
const pages = readdirSync(root).filter((f) => f.endsWith('.html'));
const ALLOWED = new Set(); // every placeholder filled (KP, 2026-12-14)
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const FOOTER = ['privacy.html', 'terms.html', 'contact.html'];
const problems = [];
const idsOf = new Map();

const strip = (html) => html.replace(/<!--[\s\S]*?-->/g, '');
for (const page of pages) {
  const html = strip(readFileSync(join(root, page), 'utf8'));
  idsOf.set(page, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])));
}

for (const page of pages) {
  const raw = readFileSync(join(root, page), 'utf8');
  const html = strip(raw);
  if (!raw.startsWith('<!DOCTYPE html>')) problems.push(`${page}: does not start with <!DOCTYPE html>`);
  if (!/<title>[^<]*fig by Wisr LLC<\/title>/.test(html)) problems.push(`${page}: title lacks "fig by Wisr LLC"`);

  // Links and sources.
  for (const [, url] of html.matchAll(/\s(?:href|src|srcset)="([^"]+)"/g)) {
    if (/^(https?:|mailto:)/.test(url)) {
      if (url.startsWith('http')) problems.push(`${page}: external URL ${url}`);
      continue;
    }
    const [path, hash] = url.split('#');
    const target = path === '' ? page : normalize(path.replace(/^\//, ''));
    if (path !== '' && !existsSync(join(root, target))) { problems.push(`${page}: missing ${url}`); continue; }
    if (hash && !(idsOf.get(target) ?? new Set()).has(hash)) problems.push(`${page}: missing anchor ${url}`);
  }

  // Tag balance.
  const stack = [];
  for (const [, close, name] of html.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g)) {
    const tag = name.toLowerCase();
    if (VOID.has(tag)) continue;
    if (!close) { stack.push(tag); continue; }
    const top = stack.pop();
    if (top !== tag) { problems.push(`${page}: </${tag}> closes <${top}>`); break; }
  }
  if (stack.length) problems.push(`${page}: unclosed ${stack.join(', ')}`);

  // Shared footer.
  const footer = html.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)?.[0] ?? '';
  if (!footer.includes('&copy; 2026 Wisr LLC')) problems.push(`${page}: footer lacks the copyright line`);
  for (const f of FOOTER) if (!new RegExp(`href="/?${f}"`).test(footer)) problems.push(`${page}: footer lacks ${f}`);

  // Placeholders and filler.
  for (const [ph] of html.matchAll(/\{\{[^}]*\}\}/g)) if (!ALLOWED.has(ph)) problems.push(`${page}: placeholder ${ph}`);
  if (/lorem|ipsum|TODO|TBD/i.test(html)) problems.push(`${page}: filler text`);
}

if (!existsSync(join(root, 'CNAME')) || readFileSync(join(root, 'CNAME'), 'utf8').trim() !== 'figapp.co') problems.push('CNAME is not figapp.co');

if (problems.length) { console.error(problems.join('\n')); console.error(`FAIL: ${problems.length} problem(s)`); process.exit(1); }
console.log(`OK: ${pages.length} pages, links, anchors, tags, footer and placeholders checked`);
