# AI 多方案决策引擎 & 快讯驱动自动交易 (`src/features/ai-copilot`)

## 1. 业务职责
交易台核心 AI 主操作区，负责融合 **左侧实时情报 (`useNewsStore`) × 币安实时盘面 (`useMarketStore`) × 用户当前持仓 (`usePaperStore`)**：
- 实时推演 3 套不同风险梯度的可执行交易剧本，支持一键执行；
- **快讯驱动自动交易**：监听新出现的高冲击快讯，经 AI 引擎与多重风控过滤后自动在模拟账户下单。

## 2. 核心架构与数据流
- `aiSignalEngine.ts`：**纯推理逻辑层**（与 UI 解耦）。
  - **🛡️ 利润守护者风控底座（ATR 动态止损 + 以损定仓 + 动态分层杠杆 + 1R 落袋保本）**：根据实时 1m K 线计算 14 周期 ATR 并换算为波段防插针基准（`0.65% ~ 2.2%`），再按用户设定的「单笔最大亏损额 (`riskPerTradeUsd`，默认 300U)」反推仓位；杠杆结合「止损波动率 + 信号置信度 + DeepSeek 建议基准杠杆（若有）+ 风险档位（稳健 ≤8x / 均衡 ≤15x / 激进 ≤maxLeverage）」动态拉开，并始终受强平缓冲上限与 `maxLeverage` 硬兜底；自动在 `+1.0R` 挂载第一阶段落袋价 `partialTpPrice`。
  - **危机救援模式 (`CRISIS_RESCUE`)**：仅当反向快讯冲击度 ≥ `rescueMinImpact`（默认 `8.8`）且持有反向仓位时触发，避免普通反向消息打断持仓。
  - **机会捕捉模式 (`OPPORTUNITY`)**：输出「均衡顺势 (市价) / 稳健挂单 (限价) / 激进追击」三套方案，每套均带以损定仓参数、1R 落袋价与失效条件。
- `autoTraderStore.ts`：自动交易状态（`running`、`config` 风控参数、`logs` 决策日志、`processedKeys` 快讯去重、`lastTradeAt` 冷却计时）。全部持久化到 `localStorage`（键 `ai-futures-auto-trader-v1`），**刷新页面后自动恢复运行**，且去重记录（保留 24 小时）保证同一条快讯不会重复下单。
- `autoTraderEngine.ts`：自动交易执行器，`useAutoTraderRunner()` 每 4 秒调用一次 `runAutoTraderTick()`：
  1. **日内熔断**：今日 AI 单已实现亏损 ≤ `-dailyLossLimit` 时自动停止；
  2. **清理挂单**：AI 限价单超过 `limitOrderTtlMin` 未成交自动撤销；
  3. **筛选快讯**：未处理（按标题去重）、发布在 `newsMaxAgeMin` 内、冲击度 ≥ `minImpact`；方向为中性的高冲击快讯不下单，但会写一条 INFO 日志「等待盘面脉冲确认」；
  4. **逐币种决策**（快讯的 `symbols`）：调用 `generateStrategySuite` →
     - 危机救援：仅自动平掉 **AI 开的** 反向仓位（手动仓位只记录风控提醒）；
     - 机会捕捉：依次检查 快讯方向与盘面一致 → 置信度 ≥ `minConfidence` → 冷却期 → 无同币种持仓/挂单 → 持仓数 < `maxPositions`；
     - 按 `riskProfile` 选方案，杠杆压到 `maxLeverage` 以内，仓位 = 可用余额 × `marginPct`% × 杠杆 ÷ 价格，带方案止盈止损下单（`source: 'AI_AGENT'`）。
  5. **盘面脉冲触发**（`startPulseWatcher`，由币安 WebSocket 推送驱动）：免费新闻源有几分钟延迟，而 CPI 等数据行情在前几秒就走完，因此直接以价格为准：
     - **重大数据窗口**（经济日历 `High` 事件公布前 5 分钟 ~ 后 20 分钟，见 `getActiveMacroWindow`）：15 秒内涨跌 ≥ 0.3% 即触发；
     - 窗口外：60 秒内涨跌 ≥ 0.8% 才触发；两次脉冲至少间隔 60 秒。
     - 触发后通过 `useNewsStore.injectSignalEvent` 生成一条「盘面脉冲」信号（方向 = 价格方向）并设为 AI 焦点，再走与快讯相同的 `evaluateNewsForSymbol` 风控链路。
- `AutoTraderCard.tsx`：自动交易控制台（启停、今日统计、参数面板、决策日志）；处于重大数据窗口时显示琥珀色「⚡ 重大数据窗口」提示。
- `AiCopilotPanel.tsx`：交互视图层，顶部「开启自动交易」按钮与控制台共用同一个 store。

## 3. 交互与动效关键点
- 方案切换胶囊使用 `layoutId="ai-plan-tab"` 弹簧指示器，方案卡切换带 `AnimatePresence` 过渡。
- 触发危机救援模式时，面板边框与背景渐变切换为 `sell` 警示色。
- 参数面板展开/收起使用 `springGentle` 高度动画，日志行使用 `listItemVariants` 进场。

## 4. 对外接口 & 待办扩展
- 对外唯一导出：`<AiCopilotPanel />`。
- 待办扩展：
  - 接入带「实际公布值（Actual）」的商业日历，直接按 Actual vs Forecast 差值下单（当前 ForexFactory 免费源只有预期值和前值）；
  - 自动交易只在浏览器打开本页时运行，24 小时托管需要迁移到常驻后端；
  - 将 `generateStrategySuite` 接入真实 LLM，对快讯做语义级情绪判断（当前为关键词打分）；
  - 非当前主图币种仅有实时价格，可补充后台 K 线订阅提升技术面判断；
  - 自动交易绩效统计（胜率、盈亏比）面板。
