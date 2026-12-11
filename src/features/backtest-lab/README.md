# Backtest Lab (`src/features/backtest-lab`)

面向实盘策略研发的**真实历史数据回测与量化验证实验室**，直接内置于产品内并通过顶部导航栏「策略回测」新标签页（`?page=backtest`）访问。

## 模块结构

- `binanceHistory.ts`：分页直连币安 U 本位永续合约历史 K 线（`/fapi/v1/klines`）与历史资金费率（`/fapi/v1/fundingRate`），支持近 30 / 90 / 180 天、15m / 1h / 4h 真实行情。
- `backtestEngine.ts`：严格无未来函数（第 `i` 根收盘出信号、第 `i+1` 根开盘价+滑点成交）的事件驱动回测引擎，内置双边手续费、滑点、ATR 动态止损、以损定仓、1R 落袋 50%+保本止损，并提供 4 套基准策略（多因子共振严选、极端费率逆向回归、EMA200+唐奇安突破、布林极值回归）。
- `EquityCurveChart.tsx`：高清 Canvas 策略净值曲线（对比现货买入持有基准）+ 水下回撤（Underwater Drawdown）双图。
- `BacktestLabPage.tsx`：参数调优侧栏 + 6 大核心量化指标（净收益、胜率/盈亏比、盈利因子、单笔数学期望、最大回撤/夏普、手续费损耗）+ **DeepSeek 量化风控总监诊断** + 逐笔历史成交审计表。
