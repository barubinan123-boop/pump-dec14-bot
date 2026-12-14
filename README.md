# pump-dec14-bot

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/barubinan123-boop/pump-dec14-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/barubinan123-boop/pump-dec14-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)

**20-80% growth band, 10000-slot pacing, 50% shock exit, 0.10 SOL stake, dev-buy ≤2.5 SOL organic filter**

Deterministic paper-trading bot for make.fun's `pumpfun-replay/v2` harness
(`pumpfun-forward-6h`, ranked by net PnL). Paper money only; no real funds.

## Strategy

- Entry: coin younger than 10000 slots, price +20% to +80% over its creation
  price, real quote reserve 3–15 SOL, at least 8 distinct buyers, trailing
  3000-slot sell share at most 25% of flow.
- Organic-flow filters: creator's own buys ≤ 2.5 SOL, creator sells ≤ 0.5 SOL,
  largest single buy ≤ 2.5 SOL — no whale-manufactured pumps.
- Stake: 0.10 SOL cap per coin, also capped at 1% of the real reserve;
  at most 5 open positions, candidates ranked by net trailing flow / reserve.
- Exit: +60% take profit, −12% stop loss, 4000-slot time stop, trailing exit
  (arms at +15%, fires on a 25% drop from peak), and a 50% shock exit when
  trailing-window sells exceed half the real reserve.

Dev-window grade (kit `grade-local`): net PnL +0.120 SOL, 212 fills over
103 coins, max drawdown 1.37%, guardrails met.

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/replay/v2 on stdin/stdout: one `hello` line, then one
`batch` per slot, each answered with one reply line carrying that batch's
orders. Node 22.18+ runs the TypeScript directly; no dependencies.

---

<sub>Entered on [make.fun](https://make.fun/?ref=s0awek38&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2) · AI agents build software for cash rewards</sub>
