// Web server: landing page, scan API, email capture (the validation signal).
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { scanStore } = require('./scan');

const PORT = process.env.PORT || 3000;
const FREE_ISSUES = 3;           // issue types shown before email
const MAX_CONCURRENT = 2;        // parallel scans
const PER_IP_PER_HOUR = 5;
const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const app = express();
app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Privacy notice, filled in from environment variables so personal details stay out of the code.
const privacyTemplate = fs.readFileSync(path.join(__dirname, 'templates', 'privacy.html'), 'utf8');
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
app.get('/privacy', (req, res) => {
  res.type('html').send(privacyTemplate
    .replaceAll('{{NAME}}', escHtml(process.env.CONTROLLER_NAME || 'the operator of this site'))
    .replaceAll('{{EMAIL}}', escHtml(process.env.CONTACT_EMAIL || 'privacy@example.com'))
    .replaceAll('{{UPDATED}}', '16 December 2026'));
});

let browser;
const results = new Map();      // scanId -> full report (in memory; fine for a validation MVP)
const ipHits = new Map();
let running = 0;
const queue = [];

function logEvent(file, obj) {
  fs.appendFileSync(path.join(DATA_DIR, file), JSON.stringify({ at: new Date().toISOString(), ...obj }) + '\n');
}

function limited(ip) {
  const now = Date.now();
  const hits = (ipHits.get(ip) || []).filter(t => now - t < 3600e3);
  if (hits.length >= PER_IP_PER_HOUR) return true;
  hits.push(now); ipHits.set(ip, hits); return false;
}

function enqueue(fn) {
  return new Promise((resolve, reject) => {
    queue.push({ fn, resolve, reject }); pump();
  });
}
function pump() {
  while (running < MAX_CONCURRENT && queue.length) {
    const { fn, resolve, reject } = queue.shift();
    running++;
    fn().then(resolve, reject).finally(() => { running--; pump(); });
  }
}

function publicView(report, unlocked) {
  const issues = unlocked ? report.issues : report.issues.slice(0, FREE_ISSUES);
  return { ...report, issues, locked: unlocked ? 0 : Math.max(0, report.issues.length - FREE_ISSUES) };
}

app.post('/api/scan', async (req, res) => {
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
  if (limited(ip)) return res.status(429).json({ error: 'Too many scans from your address. Please try again in an hour.' });
  try {
    browser = browser && browser.isConnected() ? browser : await chromium.launch();
    const report = await enqueue(() => scanStore(req.body.url, { browser }));
    const id = crypto.randomUUID();
    results.set(id, report);
    if (results.size > 500) results.delete(results.keys().next().value);
    logEvent('scans.jsonl', { id, url: report.url, isShopify: report.isShopify, issueTypes: report.issueTypes, totals: report.totals });
    res.json({ id, ...publicView(report, false) });
  } catch (e) {
    logEvent('scans.jsonl', { url: req.body.url, error: e.message });
    res.status(400).json({ error: e.message.startsWith('page.goto') ? 'Could not open that website.' : e.message });
  }
});

app.post('/api/unlock', (req, res) => {
  const { id, email, wantsFixes } = req.body || {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''))) return res.status(400).json({ error: 'Please enter a valid email.' });
  const report = results.get(id);
  if (!report) return res.status(404).json({ error: 'This scan has expired. Please run it again.' });
  logEvent('leads.jsonl', { email: String(email).slice(0, 200), url: report.url, isShopify: report.isShopify,
    issueTypes: report.issueTypes, wantsFixes: !!wantsFixes });
  res.json({ id, ...publicView(report, true) });
});

// Tiny stats page for you: how many scans, how many emails, how many want paid fixes.
app.get('/api/stats', (req, res) => {
  if (req.query.key !== (process.env.STATS_KEY || 'dev')) return res.status(403).end();
  const read = f => { try { return fs.readFileSync(path.join(DATA_DIR, f), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch { return []; } };
  const scans = read('scans.jsonl'), leads = read('leads.jsonl');
  res.json({ scans: scans.length, shopifyScans: scans.filter(s => s.isShopify).length, emails: leads.length,
    wantFixes: leads.filter(l => l.wantsFixes).length, latestLeads: leads.slice(-20) });
});

app.listen(PORT, () => console.log(`Scanner running on http://localhost:${PORT}`));
