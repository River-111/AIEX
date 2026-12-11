# 本地虚拟撮合引擎 (`src/shared/paper-engine`)

## 1. 模块职责
在无需真实交易所账户与 API Key 的前提下，基于实时市场价格完成**仿真开平仓、保证金核算、限价挂单触价成交、止盈止损触发及浮动盈亏（PnL）计算**。

## 2. 核心状态 (`usePaperStore`)
状态通过 `zustand/middleware` 的 `persist` 自动持久化至浏览器 `localStorage`（键名：`ai-futures-paper-account-v1`）：
- `availableBalance`: 可用演示体验金（初始 `100,000 USDT`，支持一键重置）。
- `positions`: 当前持仓列表，区分 `MANUAL`（手动）与 `AI_AGENT`（AI 策略开仓）。
- `openOrders`: 当前未成交的限价委托单。
- `tradeHistory`: 最近 50 条开平仓与已实现盈亏流水（附带可选的 `positionId`、`leverage`、`takeProfit`、`stopLoss`、`triggerTitle` 字段，向后兼容已有本地数据，用于历史节点流链路串联）。

## 3. 对外暴露核心方法与真实费率模型
- **真实合约费率模拟**：按币安 U 本位标准计费——吃单（市价/止损）`0.05%`（`TAKER_FEE_RATE`）、挂单（限价触价）`0.02%`（`MAKER_FEE_RATE`）；开仓即扣除开仓手续费，平仓与分批落袋结算时扣除平仓手续费并记录扣除双边手续费后的净已实现盈亏。
- `placeOrder(input)`：手动下单面板 (`trade-panel`) 与 AI 交易助手 (`ai-copilot`) **共用同一下单入口**（支持传入 `partialTpPrice` 第一阶段落袋价）。
- `partialCloseAndBreakeven(positionId, markPrice, ratio)`：**🛡️ 利润守护者执行入口**——触及 `partialTpPrice` 时自动平掉 50% 仓位结算落袋净盈利，并将剩余 50% 仓位的止损价移至**真保本价**（开仓均价顺盈利方向偏移 `0.12%` 缓冲，覆盖双边手续费与资金费率/滑点，标记 `breakevenMoved: true`），同时写入 `PARTIAL_CLOSE_LONG / PARTIAL_CLOSE_SHORT` 流水供节点画布展示。
- `closePosition(positionId, markPrice, reason)`：按当前标记价格平仓，扣除平仓手续费并结算净盈亏。
- `onPriceTick(symbol, currentPrice)`：由行情层每次价格跳动触发，执行限价单触线成交（按 Maker 费率）、1R 落袋保本检查与 TP/SL 检查（已保本仓位触发止损时自动标记为 `🛡️ 触发保本止损 (BE)`）。
