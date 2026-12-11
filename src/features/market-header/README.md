# 顶部行情与账户状态栏 (`src/features/market-header`)

## 1. 业务职责
展示当前永续合约的 24h 行情、演示账户权益与浮动盈亏、币安连接状态，并提供工作台模块管理和外观设置。

## 2. 核心状态与数据流
- **订阅行情**：从 `useMarketStore` 读取 `activeSymbol`、`tickers`、`status`。
- **订阅资产**：从 `usePaperStore` 读取 `availableBalance` 与 `positions`，实时汇总全仓动态权益（Equity）。

## 3. 交互与动效关键点
- 在 K 线工具栏选择交易对后，顶部状态栏通过共享行情状态同步显示对应指标。
- **模块管理浮层 (`ModuleManagerPopover`)**：点击顶部「模块管理」按钮可实时开关 6 个工作台模块（实时情报雷达、K 线主图、盘口深度、持仓与历史、AI 决策引擎、手动合约下单），支持一键全部显示，状态持久化至 `useLayoutStore`。
- 点击右侧币安连接状态可手动触发重连。

## 4. 对外接口 & 待办扩展
- 对外唯一导出：`<MarketHeader />`（见 `index.ts`）。
- 后续可扩展：24h 成交额单位切换。
