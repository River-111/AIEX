# Neural Brain (`src/features/neural-brain`)

## 业务职责
高频量化遥测风格的「AI 大脑」独立可视化交易驾驶舱，严格接入真实实时数据（币安永续合约 REST/WS、PAnews/CoinDesk/ForexFactory 新闻日历、Hyperliquid 聪明钱巨鲸持仓、DeepSeek 决策引擎与本地模拟撮合账本）。

## 数据流
账户总权益从 `paperStore` 汇总 AI 交易账户和子账户的可用余额、持仓保证金、挂单冻结与浮盈。子账户划转不会改变总权益。

## 模块结构与交互关键点

- `NeuralBrainPage.tsx`：全屏驾驶舱主容器，包含顶部 `[● LIVE FEED]` 滚动遥测带、上排三列量化遥测区、中间全宽 `NEURAL SHELL` 舞台（左 5 路 `MODEL INPUTS` 发光迷你折线 + 中央 3D 环面 + 右侧 `AI EXECUTIONS` 订单堆叠与直方图）以及下排双列监控区。
- `NeuralShellCanvas.tsx`：WebGL Three.js 高密度 3D 点云环面（5,376 发光粒子 + 680 根动态径向光针射线）+ 同步 2D Canvas 贝塞尔神经导管、流动光粒与环面 HUD 遥测浮标。
- `TopDeckPanels.tsx`：上排三列量化遥测面板：
  1. `WALLET`：今日盈亏 / 总资产切换、24h 成交数、胜率、保证金占用与自动交易开关。
  2. `PERP SPOT & DEPTH`：透明背景高频 Canvas K 线 + 币安实时盘口买卖深度阶梯。
  3. `FEED LATENCY & BASIS` + `WIRE INSPECTOR`：多源价格/EMA/AI 冲击对比曲线与实时滚动数据包日志。
- `BottomDeckPanels.tsx`：下排双列监控面板：
  1. `HYPERLIQUID WHALES & EXECUTION TAPE`：Hyperliquid 顶级盈利地址实时持仓流水、多空共识深度条与 4 格霓虹 KPI 条。
  2. `RISK GUARDIAN 3D`：3D 透视 ATR 波动率漏斗与利润守护轨迹 Canvas + 风控参数 KPI 条。

页面标签和神经环面的 HUD 跟随全站中英文设置。

## 待办扩展
可按子账户拆分展示保证金占用。
