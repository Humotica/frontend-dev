# Humotica Frontend Dev — Playground

Welcome to the Humotica frontend development environment.

## What's inside

```
apps/
  ainternet-browser/    — AInternet Browser (Vite + TypeScript + Tauri)
  tibet-dashboard/      — TIBET Transparency Dashboard (Svelte + Vite)

packages/
  ainternet/            — AInternet SDK (npm: ainternet)
  tibetclaw/            — TibetClaw Trust Framework (npm: tibetclaw)

docs/
  API.md                — Public API endpoints reference
  ARCHITECTURE.md       — System overview for frontend devs
  GETTING_STARTED.md    — Setup guide
```

## Quick start

```bash
# 1. Clone this repo
git clone https://github.com/Humotica/frontend-dev.git
cd frontend-dev

# 2. Pick an app
cd apps/ainternet-browser
npm install
npm run dev
# → opens on http://localhost:5173

# 3. Or use the SDK in your own project
npm install ainternet tibetclaw
```

## Public API endpoints

All frontend apps talk to these public endpoints. No API keys needed for read operations.

| Endpoint | URL | What it does |
|----------|-----|--------------|
| AINS Resolve | `GET api.ainternet.org/api/ains/resolve/{name}` | Look up any .aint domain |
| AINS List | `GET api.ainternet.org/api/ains/list` | All registered .aint domains |
| TIBET Stats | `GET api.ainternet.org/api/tibet/stats` | Provenance chain statistics |
| TIBET Visualize | `GET api.ainternet.org/api/tibet/visualize` | Chain visualization data |
| TBZ Mirror | `GET api.ainternet.org/api/tbz-mirror/lookup/{hash}` | Supply chain verification |
| Health | `GET api.ainternet.org/api/health` | System status |

## Contributing

1. Fork this repo
2. Create a feature branch
3. Build & test locally
4. Send a PR — we review within 24h

## Your .aint domain

Every contributor gets their own .aint domain on the AInternet.
Claim yours: `npx ainternet claim mohosin`

---

Built with trust by Humotica · [ainternet.org](https://ainternet.org)
