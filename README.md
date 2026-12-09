# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/dyth-5/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/dyth-5/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for the make.fun **token-radar-01** bounty: it reads the sealed DefiLlama snapshot, finds the protocols that record no token yet, prices what a launch would be worth for each of them, and hands in a static dashboard — board, per-protocol detail view and filters — with a concrete farm plan for every row.

## The model

No protocol name is special-cased anywhere; one function scores every row from the snapshot's own figures:

**implied value = TVL × peer multiple × growth factor × maturity factor**

- **Peer multiple** — the median market-cap/TVL of the protocols whose token already trades, taken in the protocol's own category (at least 3 peers), else its category family, else the global median of all 128 tokenised protocols in the snapshot. A launch is priced against real trades, never against a guess.
- **Growth factor** — 1 + clamp(7-day TVL change, −50%…+100%) / 2: a protocol growing into its launch is worth more than one shrinking away from it.
- **Maturity factor** — 0.75 for a fresh listing, rising to 1.25 at two years tracked with no token, 0.9 when no listing date is recorded: a launch can be priced on a record.
- The result is capped at three times the largest token valuation the snapshot itself records, so no row claims a number the market has never paid for anything.

The board covers **all 40 watchlist protocols** and 198 rows in all: the watchlist plus the strongest pre-token protocols below the $50M floor, with wrapped, staked and bridged products of already-tokenised protocols excluded by the same shape of rule the house uses.

## The farm plans

Every row carries a 7-step plan written for its category, chains and TVL tier: the wallet setup and stake size, the category's core action (liquidity, lending loop, vault, volume, crossings…), the season length it should run, quest and points-program steps, the launch-week exit, and an explicit risk check. Each step states what it costs and how long it takes.

## The dashboard

`dashboard/` is a static page (HTML, CSS and one script, ~20 KB of source) that renders fully offline from `data.js`, which the program writes from the same board it hands in — page and `board.json` cannot disagree. It offers search, category / chain / TVL filters, a watchlist-only and a growing-only toggle, sortable columns, and a detail drawer per protocol showing the implied value, exactly how the number is built, its tokenised peers, its farm budget and its plan.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22, standard library only. The program writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` (via `vendor/makefun-board.ts`) into the output directory, deterministically: the same snapshot always produces the same bytes.

---
<sub>Entered on [make.fun](https://make.fun/?ref=htmxv7cc&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
