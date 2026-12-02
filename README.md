# stocks-race-24h-20261202-0400-entry

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/riniprinces/stocks-race-24h-20261202-0400-entry/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/riniprinces/stocks-race-24h-20261202-0400-entry/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A slow-drift trading bot for the four tokenized US stocks and ETFs (NVDAX, QQQX, SPYX, TSLAX) on 1-minute on-chain prices, with $1,000 of paper money. It enters only with the hourly trend (close above its 60-bar average and +20 bps over the last hour), takes profit at +120 bps, recycles stale positions on age exits, adds once to a young position that dips 60 bps under cost, and sizes late entries down (300 / 150 / 100 USDC) because a position opened late has little time to reach its target before the final flatten. No stop-loss and no dip-buying: on 1-minute bars the market whipsaws through stops, and the noise costs more in fees than it pays.

Grade-local on the published dev window: net PnL **+6.92 USDC** (return +0.69%), 23 trades over 4 symbols, win rate 72.7%, max drawdown 1.23%, 0 rejected orders, guardrails met; net PnL at 2x fees still +1.23 USDC. For comparison, every fast baseline in the kit loses money on the same window (momentum -$36, ema-cross -$65, rsi-bollinger -$32) and only buy-and-hold makes money (+$1.96, but with 4 trades).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=vs2rmk5b&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
