# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kinginmind/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/kinginmind/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Launch Radar: a program that reads a sealed DefiLlama snapshot of the protocol universe and ranks pre-token protocols by implied value, with a farm plan for each one. The implied value is calibrated on live-token comps: for each category, the median market-cap / TVL ratio of protocols whose tokens already trade (winsorized at 1.0, shrunk toward the overall median, and only used when at least 3 comps back the category), applied to the protocol's TVL and adjusted for seven-day growth, age with no token on record, and chain breadth. The dashboard is a static page with a sortable, filterable board, a detail view per protocol, and a live-token view set aside with market caps. "No token" always means the record shows no token, never that the protocol has none.

> Status: the three screenshots in `screenshots/` are placeholders, generated locally because no real browser could run in this sandbox. Retake them in a real browser from the built dashboard (see below) and re-run `main.ts` before submitting, then remove this note.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Node.js 22.18 or later is required (Node 24 works). The grader mounts the sealed snapshot at `/input/snapshot.json` and runs `main.ts` with no network. The program writes `out/board.json` (178 rows on this snapshot: the 40-protocol watchlist plus 138 early pre-token protocols below the floor, ranked by implied value), `out/data.js`, `out/dashboard/`, `out/screenshots/` and `out/dossier.json`.

Screenshots (1440 x 900, in a real browser):

```sh
# 1. Board:            out/dashboard/index.html
# 2. Detail view:      out/dashboard/index.html#p=steakhouse-financial
# 3. Filtered view:    out/dashboard/index.html#category=Lending
```

## Model (radar-2)

```
implied = round(tvl_usd x comp_ratio
  x (1 + clamp(change_7d, -50, 100) / 100 x 0.35)
  x (0.75 + min(age_days, 1095) / 1095 x 0.25)
  x (1 + 0.02 x min(chains - 1, 4)))
```

`comp_ratio` is the category's shrunk median mcap / TVL among live-token comps, or the overall median (0.2138 on this snapshot) when the category has fewer than 3 comps. Confidence (35-95) scores the evidence behind a row and never changes its rank. Farm plans are derived from each protocol's own category, chains, TVL and age, with capital, weekly cadence, hold time, the category's main risk, and cost and time per step.

## Layout

- `main.ts` - entrypoint: reads the snapshot, writes the board, dashboard data, screenshots and dossier.
- `lib/model.ts` - the radar-2 model, comps, confidence and farm plans.
- `dashboard/` - the static page (`index.html`, `app.css`, `app.js`), no network.
- `vendor/makefun-board.ts` - make.fun's dossier library, as shipped in the kit.
- `screenshots/` - the three required screenshots (placeholders for now, see Status above).

---

<sub>Entered on [make.fun](https://make.fun/?ref=5anp2ckb&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
