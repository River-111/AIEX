# Binance 实时行情网关 (`src/shared/binance`)

## 1. 模块职责
100% 纯直连币安 U 本位永续合约（USDⓈ-M Futures）**免鉴权公开实时行情**，无任何本地模拟回退数据，为整个交易台提供真实 1m K 线、10 档盘口深度、逐笔成交、标记价格与资金费率。

## 2. 核心数据流与自动重连机制
- **REST 快照**：优先浏览器直连 `https://fapi.binance.com`（失败自动回退本地 Vite 代理 `/binance-fapi`），拉取历史 150 根 1m K 线、24h 行情、初始 10 档盘口与初始最近 20 笔逐笔成交。
- `publicRest.ts` 提供 `fetchBinanceCandles`，供行情快照和备用图表按请求周期读取真实 K 线。备用图请求支持取消，直连和代理分别设超时。
- **WebSocket 实时流**：按币安合约最新分区规范建立两条直连流：
  - `wss://fstream.binance.com/public/stream`：订阅当前活跃币种的 `@depth10@100ms` 盘口深度。
  - `wss://fstream.binance.com/market/stream`：订阅当前活跃币种的 `@aggTrade`、`@markPrice@1s` 与 `@kline_1m`，同时后台订阅其余支持币种的 `@aggTrade` 与 `@markPrice@1s`，确保切币后跨币种持仓盈亏与止盈止损仍实时更新。
- **断线自动重连**：当 WebSocket 意外断开时自动进入 `reconnecting` 状态并在 2 秒后持续自动重连，右上角状态栏亦支持手动触发重连。

## 3. 联动关系
每次收到币安最新逐笔成交价更新时，自动调用 `usePaperStore.getState().onPriceTick(symbol, price)` 驱动本地撮合与止盈止损检查。
