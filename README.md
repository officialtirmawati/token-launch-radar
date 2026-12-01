# Launch Radar — a token launch radar

A make.fun bounty entry (`token-radar-01`): the radar reads a sealed DefiLlama snapshot of 758
protocols, ranks every one that records no token and is not a wrapped, staked or bridged product of
one that trades (198 protocols: the 40 on the watchlist plus 158 more below the $50M floor), and
shows the board as a static, offline dashboard with a per-protocol detail view, a seven-step farm
plan with its cost and time, and a live-token view set apart at market values.

## The model (radar-2)

`implied = fitted × odds × growth × maturity × breadth`

- **fitted** — `exp(a + b × ln TVL)`, least squares of log market cap on log TVL over the snapshot's
  live-token protocols (a = 7.930, b = 0.462, R² = 0.14, n = 118 on the competition snapshot).
  A multiple that falls as a protocol gets bigger, as the live market itself does.
- **odds** — the cohort launch rate: 0.7 × its age bucket's rate + 0.3 × its category's rate
  (categories with at least 20 protocols), clamped to 0.05…0.95.
- **growth** — `1 + clamp(change_7d, −60, 120) / 100 × 0.5`.
- **maturity** — `0.6 + min(age, 1095) / 1095 × 0.4` (unknown age counted as 365 days).
- **breadth** — `1 + 0.02 × min(chains − 1, 5)`.

No name is ever special-cased: every value follows from the protocol's own snapshot figures. The
dashboard recomputes the implied value in the page from the row's own figures and shows whether it
matches the board.

Farm plans are seven steps derived from the protocol's category, chains, TVL and age, with capital
sized to its TVL ($50–$250) and gas priced for its chain. The verdict is **FARM** when the plan's
gas is under 5% of the capital, **THIN** under 15%, otherwise **SKIP**.

## Run it

Node 22, standard library only, no install, no network:

```sh
# from this directory, against a copy of the snapshot:
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

That writes `out/board.json` (the ranked board), `out/data.js` (the dashboard's data),
`out/dashboard/` (index.html, app.css, app.js), `out/screenshots/` (the three views) and
`out/dossier.json` (the summary the judge reads). Open `out/dashboard/index.html` in a browser
— the page reads `data.js` beside it and needs nothing else.

Two runs over the same snapshot write byte-identical outputs: the model is a pure function of the
snapshot, and the dashboard is static.

## Layout

```
main.ts                  the entry point: snapshot in, board + dashboard + dossier out
lib/model.ts             the model: fit, odds, implied value, farm plans, board checks, data.js
vendor/makefun-board.ts  make.fun's own dossier library, copied from the kit as instructed
dashboard/index.html     the page (loads ../data.js, then app.js)
dashboard/app.css        the dark radar theme; system fonts, no external assets
dashboard/app.js         the board, filters, sort, detail view, live view, model panel
screenshots/             1-board.jpg, 2-detail.jpg, 3-filtered.jpg (the three required views)
```

## What the board does not claim

An implied value is this entry's own estimate, never make.fun's, and never a prediction that a
token will be issued or when. A protocol the snapshot records as having no token may still have
one its DefiLlama record does not carry. Nothing here is investment advice.
