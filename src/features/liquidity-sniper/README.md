# AI 清算猎杀与反转狙击专席 (`src/features/liquidity-sniper`)

## 1. 业务职责
与原生 Lightweight Charts K 线主图上的三大猎杀图层（`热力止损池`、`扫损靶心`、`AI 狙击轨道`）同频联动，为「选择工作流 → AI 猎杀清算 · 反转狙击」提供右侧专属的**清算吸收诊断**与 **AI 反转狙击执行舱**，统一沿用终端字号、`formatPrice` 精度、语义化配色与 Liquid Glass 控件。

## 2. 数据流
- 反转狙击按账户杠杆和单笔名义限额估算下单数量。委托通过共享 AI 交易风控后才会冻结保证金或成交。
- 复用 `src/shared/sniper/sniperQuant.ts` 共享量化底座：当左侧原生 K 线启用任一猎杀图层时，主图当前周期（`1m`–`1D`）K 线数据直接同步至 `useSniperStore`；单独打开右侧面板时自动回退订阅 `subscribeCandles`。
- 结合 `useMarketStore` 实时标记价、买卖盘口深度与逐笔成交，实时计算多空止损池磁吸天平、三维订单流吸收分、诱多/诱空背离预警及 ATR 以损定仓狙击蓝图。
- 下单直连 `usePaperStore.placeOrder`（`source: 'AI_AGENT'`），自动挂载 `1R` 保本触发价 `partialTpPrice`、ATR 止损与对侧止损池目标位，并触发右上角 Liquid Glass Toast。
- 支持一键调用 `/proxy-deepseek/chat/completions` 以 SSE 流式生成当前清算热力路径的 Markdown 战术推演。

## 3. 核心模块与交互关键点
- 行情连接中且没有 K 线时，吸收诊断与狙击舱分别使用指标与表单骨架。

- `AbsorptionTapePanel`（**吸收诊断**）：展示上下方 `100x` 强平止损池磁吸比例、接针吸收分 / 主动买盘占比 / 盘口挂单墙失衡度、诱多诱空陷阱提示及实时主力扫单脉冲。
- `SniperConsolePanel`（**AI 狙击舱**）：复用 `GlassTabs` 切换智能 / 限价接针 / 市价直击模式，展示三项共振校验清单、4 列核心价格锚点、`$100–$1000` 以损定仓预算、`GlassButton` 一键执行与 DeepSeek 流式战术推演及当前标的持仓/挂单管理。

## 4. 对外接口与待办扩展
- 通过 `index.ts` 对外导出 `<AbsorptionTapePanel />` 与 `<SniperConsolePanel />`。
- 后续可扩展跨交易所清算池聚合对比。
