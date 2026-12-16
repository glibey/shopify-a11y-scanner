# Shopify EAA accessibility scanner

## What this is
A validation MVP for a micro-SaaS idea: a Shopify app that finds real WCAG problems in a store's theme
and suggests code fixes (~€29–49/month), sitting between cheap overlay widgets ($9–19/mo, which don't fix
anything) and expensive audit services (~$599/mo). Driver: the European Accessibility Act, in force since
28 June 2025; enforcement has started (fines in Czechia, warning letters to German shops).

Before building the paid app we test demand with a free scanner: it shows the 3 worst issue types,
the full report needs an email, and a checkbox asks "I'd pay ~€29/month for an app that fixes these".
That checkbox ratio is the key metric.

## Owner
Frontend developer (Angular mostly, some React), based in Slovenia, works on this 1–3 hours a day,
prefers code over sales. Talks in Ukrainian.

## Code
- `scan.js` — Playwright + axe-core; scans home, one product page and /cart; WCAG 2.2 AA tags; SSRF guard
  (`ALLOW_PRIVATE=1` only for local tests).
- `server.js` — Express: landing page, `/api/scan`, `/api/unlock` (email capture → `data/leads.jsonl`),
  `/api/stats?key=STATS_KEY`, `/privacy` (filled from `CONTROLLER_NAME`, `CONTACT_EMAIL` env vars).
- `public/index.html` — landing page; must itself stay accessible (axe: 0 violations).
- `batch-scan.js` + `stores.csv` — research scan of ~141 European Shopify stores; writes
  `results/summary.md` for a "we scanned 100+ European Shopify stores" post. Resumable.
- `test-store/` — fake store with planted problems for local testing.

## Deploy
Railway, from this GitHub repo, via `Dockerfile` (playwright image v1.49.1; keep the `playwright`
version in package.json identical). Volume mounted at `/app/data`.

## Status / next steps
1. Run the batch scan, turn `results/summary.md` into a post (Reddit r/shopify, Shopify Community,
   LinkedIn, dev.to). Publish aggregate numbers only, never a named list of stores with their problems.
2. No cold emailing German businesses (UWG §7 — needs prior consent).
3. Watch `/api/stats`: scans, emails, "would pay" ticks. If demand is there, build the Shopify app (React).
