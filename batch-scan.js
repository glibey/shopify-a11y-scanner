// Scan a list of stores and produce statistics for a research post.
// Usage: node batch-scan.js stores.csv [concurrency]
// Writes: results/results.jsonl (one line per store, resumable) and results/summary.md
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { scanStore } = require('./scan');

const input = process.argv[2] || 'stores.csv';
const CONCURRENCY = Number(process.argv[3] || 3);
const OUT_DIR = path.join(__dirname, 'results');
const OUT = path.join(OUT_DIR, 'results.jsonl');
fs.mkdirSync(OUT_DIR, { recursive: true });

function readCsv(file) {
  const [header, ...rows] = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
  const cols = header.split(',');
  return rows.filter(Boolean).map(r => Object.fromEntries(r.split(',').map((v, i) => [cols[i], v.trim()])));
}

function readDone() {
  if (!fs.existsSync(OUT)) return [];
  return fs.readFileSync(OUT, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
}

async function main() {
  const stores = readCsv(input);
  const doneUrls = new Set(readDone().map(r => r.input));
  const todo = stores.filter(s => !doneUrls.has(s.url));
  console.log(`${stores.length} stores, ${stores.length - todo.length} already done, scanning ${todo.length}…`);

  const browser = await chromium.launch();
  let i = 0, n = 0;
  async function worker() {
    while (i < todo.length) {
      const s = todo[i++];
      const t0 = Date.now();
      let row;
      try {
        const r = await Promise.race([
          scanStore(s.url, { browser }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 120000)),
        ]);
        row = { input: s.url, name: s.name, country: s.country, ok: true, isShopify: r.isShopify, totals: r.totals,
          pages: r.pages, issues: r.issues.map(x => ({ id: x.id, impact: x.impact, help: x.help, count: x.count, pages: x.pages })) };
      } catch (e) {
        row = { input: s.url, name: s.name, country: s.country, ok: false, error: e.message.split('\n')[0] };
      }
      fs.appendFileSync(OUT, JSON.stringify(row) + '\n');
      n++;
      console.log(`[${n}/${todo.length}] ${s.url} ${row.ok ? `crit ${row.totals.critical} ser ${row.totals.serious}${row.isShopify ? '' : ' (not Shopify)'}` : 'ERROR ' + row.error} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  await browser.close();
  writeSummary(readDone());
}

const pct = (a, b) => b ? Math.round((a / b) * 100) + '%' : '–';

function writeSummary(all) {
  const rows = all.filter(r => r.ok && r.isShopify && r.pages.some(p => !p.error));
  const N = rows.length;
  const withCritical = rows.filter(r => r.totals.critical > 0).length;
  const withAny = rows.filter(r => r.totals.critical + r.totals.serious + r.totals.moderate + r.totals.minor > 0).length;
  const checkout = rows.filter(r => r.pages.some(p => p.label === 'Cart' && !p.error));
  const cartBroken = checkout.filter(r => r.issues.some(x => x.pages.includes('Cart') && ['critical', 'serious'].includes(x.impact))).length;
  const median = arr => { const s = [...arr].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

  const rules = new Map();
  for (const r of rows) for (const x of r.issues) {
    const e = rules.get(x.id) || { id: x.id, help: x.help, impact: x.impact, stores: 0, elements: 0 };
    e.stores++; e.elements += x.count; rules.set(x.id, e);
  }
  const top = [...rules.values()].sort((a, b) => b.stores - a.stores).slice(0, 10);

  const byCountry = {};
  for (const r of rows) {
    const c = byCountry[r.country] || (byCountry[r.country] = { n: 0, crit: 0 });
    c.n++; if (r.totals.critical > 0) c.crit++;
  }

  const md = `# Accessibility of European Shopify stores — scan results

Scanned: ${all.length} stores · usable Shopify results: ${N} · not Shopify: ${all.filter(r => r.ok && !r.isShopify).length} · failed: ${all.filter(r => !r.ok).length}
Pages per store: home page, one product page, cart. Standard: WCAG 2.2 AA, automated checks (axe-core).
Date: ${new Date().toISOString().slice(0, 10)}

## Headline numbers

- Stores with at least one automated problem: **${withAny} of ${N} (${pct(withAny, N)})**
- Stores with at least one *critical* problem: **${withCritical} of ${N} (${pct(withCritical, N)})**
- Stores whose cart has a critical or serious problem: **${cartBroken} of ${checkout.length} (${pct(cartBroken, checkout.length)})**
- Median number of problem elements per store: **${median(rows.map(r => r.totals.critical + r.totals.serious + r.totals.moderate + r.totals.minor))}**

## Most common problems

| # | Problem | Impact | Stores affected |
|---|---|---|---|
${top.map((t, k) => `| ${k + 1} | ${t.help} (\`${t.id}\`) | ${t.impact} | ${t.stores} (${pct(t.stores, N)}) |`).join('\n')}

## By country

| Country | Stores | With critical problems |
|---|---|---|
${Object.entries(byCountry).sort((a, b) => b[1].n - a[1].n).map(([c, v]) => `| ${c} | ${v.n} | ${v.crit} (${pct(v.crit, v.n)}) |`).join('\n')}

## Caveats

Automated checks catch only part of WCAG problems; a store with zero findings is not necessarily accessible.
Results are a snapshot of three pages per store. Publish aggregate numbers, not a list of named stores.
`;
  fs.writeFileSync(path.join(OUT_DIR, 'summary.md'), md);
  console.log('\n' + md);
}

if (process.argv.includes('--summary-only')) writeSummary(readDone());
else main().catch(e => { console.error(e); process.exit(1); });
