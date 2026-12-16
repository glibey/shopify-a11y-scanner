// Accessibility scanner for Shopify stores: home, product and cart pages, WCAG 2.2 AA via axe-core.
const { chromium } = require('playwright');
const dns = require('dns').promises;
const net = require('net');

const AXE_SOURCE = require('fs').readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const IMPACT_ORDER = { critical: 0, serious: 1, moderate: 2, minor: 3 };

// Short plain-language notes on why each common problem matters for a shop.
const SHOP_NOTES = {
  'color-contrast': 'Low-contrast text (prices, buttons, small print) is hard to read for people with low vision.',
  'image-alt': 'Product images without alt text are invisible to screen-reader users.',
  'button-name': 'Buttons without a name (icon-only cart, search, close) are announced only as "button".',
  'link-name': 'Links without text (icon links, logo links) give screen-reader users no idea where they lead.',
  'label': 'Form fields without labels (quantity, email, search) cannot be filled in reliably with assistive tech.',
  'select-name': 'Variant pickers (size, colour) without a label are confusing for screen-reader users.',
  'html-has-lang': 'Without a page language, screen readers may read the shop in the wrong accent.',
  'document-title': 'Pages without a title are hard to tell apart in browser tabs and screen readers.',
  'heading-order': 'Skipped heading levels make the page structure hard to navigate.',
  'aria-allowed-attr': 'Wrong ARIA attributes can break how widgets are announced.',
  'nested-interactive': 'Buttons inside links (or similar) behave unpredictably with keyboards and screen readers.',
  'target-size': 'Tap targets that are too small are hard to hit for people with motor impairments.',
};

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:');
}

async function normalizeUrl(input) {
  let s = String(input || '').trim();
  if (!s) throw new Error('Please enter your store address.');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw new Error('That does not look like a web address.'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only http and https addresses can be scanned.');
  if (!process.env.ALLOW_PRIVATE) {
    const { address } = await dns.lookup(u.hostname).catch(() => ({}));
    if (!address) throw new Error('Could not find that website.');
    if (isPrivateIp(address)) throw new Error('That address cannot be scanned.');
  }
  return u.origin + (u.pathname === '/' ? '/' : u.pathname);
}

async function runAxe(page) {
  await page.addScriptTag({ content: AXE_SOURCE });
  return page.evaluate(async (tags) => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    return r.violations.map(v => ({
      id: v.id, impact: v.impact, help: v.help, helpUrl: v.helpUrl,
      tags: v.tags.filter(t => /^wcag\d/.test(t)),
      nodes: v.nodes.map(n => ({ target: n.target.join(' '), html: n.html.slice(0, 200), summary: n.failureSummary })),
    }));
  }, WCAG_TAGS);
}

async function scanPage(context, url, label) {
  const page = await context.newPage();
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    const info = await page.evaluate(() => ({
      isShopify: !!(window.Shopify && window.Shopify.shop) || !!document.querySelector('link[href*="cdn.shopify.com"],script[src*="cdn.shopify.com"]'),
      title: document.title,
      productLink: (document.querySelector('a[href*="/products/"]') || {}).href || null,
    }));
    const violations = await runAxe(page);
    return { label, url: page.url(), status: resp ? resp.status() : null, ...info, violations };
  } finally {
    await page.close();
  }
}

async function scanStore(input, { browser } = {}) {
  const start = await normalizeUrl(input);
  const ownBrowser = !browser;
  browser = browser || await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, userAgent: 'Mozilla/5.0 (compatible; A11yShopScanner/0.1)' });
  try {
    const pages = [];
    const home = await scanPage(context, start, 'Home page');
    pages.push(home);
    const origin = new URL(home.url).origin;
    if (home.productLink && new URL(home.productLink).origin === origin) {
      pages.push(await scanPage(context, home.productLink, 'Product page').catch(e => ({ label: 'Product page', error: e.message })));
    }
    if (home.isShopify) {
      pages.push(await scanPage(context, origin + '/cart', 'Cart').catch(e => ({ label: 'Cart', error: e.message })));
    }
    return summarize(start, home.isShopify, pages);
  } finally {
    await context.close();
    if (ownBrowser) await browser.close();
  }
}

function summarize(url, isShopify, pages) {
  const byRule = new Map();
  for (const p of pages) {
    for (const v of p.violations || []) {
      const r = byRule.get(v.id) || { id: v.id, impact: v.impact, help: v.help, helpUrl: v.helpUrl, wcag: v.tags,
        note: SHOP_NOTES[v.id] || null, count: 0, pages: [], examples: [] };
      r.count += v.nodes.length;
      r.pages.push(p.label);
      for (const n of v.nodes) if (r.examples.length < 3) r.examples.push({ page: p.label, ...n });
      byRule.set(v.id, r);
    }
  }
  const issues = [...byRule.values()].sort((a, b) =>
    (IMPACT_ORDER[a.impact] ?? 9) - (IMPACT_ORDER[b.impact] ?? 9) || b.count - a.count);
  const totals = { critical: 0, serious: 0, moderate: 0, minor: 0 };
  for (const i of issues) totals[i.impact] = (totals[i.impact] || 0) + i.count;
  return {
    url, isShopify, scannedAt: new Date().toISOString(), standard: 'WCAG 2.2 AA (automated checks)',
    pages: pages.map(p => ({ label: p.label, url: p.url, error: p.error || null, issues: (p.violations || []).length })),
    totals, issueTypes: issues.length, issues,
  };
}

module.exports = { scanStore, normalizeUrl };

if (require.main === module) {
  scanStore(process.argv[2]).then(r => console.log(JSON.stringify(r, null, 2))).catch(e => { console.error(e.message); process.exit(1); });
}
