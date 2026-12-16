# Shopify EAA accessibility scanner (validation MVP)

Free scanner that checks a Shopify store's home, product and cart pages against WCAG 2.2 AA
(axe-core in headless Chromium). Shows the 3 worst problem types for free; the full report
needs an email. A checkbox asks whether the merchant would pay ~€29/month for an app that
fixes the problems in the theme. That checkbox is the real test of the business idea.

## Run locally

    npm install
    npx playwright install chromium
    node server.js            # http://localhost:3000

Scan from the command line: `node scan.js somestore.com`

## Deploy

Playwright needs a real browser, so use a host that runs Docker (Railway, Render, Fly.io, a €5 VPS).
The Dockerfile is ready: build it and set:

- `STATS_KEY` — a secret for the stats page
- `PORT` — if your host requires a specific one

Mount a volume on `/app/data` so leads survive restarts.

## Watch the results

`/api/stats?key=YOUR_STATS_KEY` shows: number of scans, how many were Shopify stores,
emails collected, and how many ticked "I'd pay".

Raw data: `data/scans.jsonl`, `data/leads.jsonl`.

## Before going public

- Add a privacy notice (you collect emails in the EU: GDPR).
- Results are kept in memory; a restart drops unopened reports (fine for now).
- `ALLOW_PRIVATE=1` is only for local testing; never set it in production.
