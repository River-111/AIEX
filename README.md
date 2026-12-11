# AI Futures Demo · 智能永续合约交易演示框架

基于 **React 19 + Vite + Tailwind CSS v4 + Motion + Lightweight Charts** 构建的 AI 合约交易演示终端。

## ✨ 核心特性

1. **免开户真实行情直连 (`src/shared/binance/`)**
   - 自动拉取币安 U 本位永续合约公开 REST K 线快照与 WebSocket 实时盘口/逐笔成交流（无需 API Key）。
   - 内置**无网/受限环境自动降级**：超时自动无缝切换至本地高频仿真行情流，右上角可随时一键切换。
2. **本地虚拟撮合引擎 (`src/shared/paper-engine/`)**
   - 默认提供 `100,000 USDT` 演示体验金（`localStorage` 自动持久化，支持一键重置）。
   - 支持市价即时成交、限价挂单实时触价撮合、止盈止损（TP/SL）自动平仓及动态未实现盈亏（PnL & ROE%）跳动结算。
3. **AI 策略决策与自动跟单 (`src/features/ai-copilot/`)**
   - 实时评估短周期均线动量与 10 档盘口买卖压失衡度，生成交易信号卡片，支持**一键执行 AI 策略**或开启 **AI 自动托管**。
   - 推理层 (`aiSignalEngine.ts`) 与 UI 解耦，可随时替换为真实大模型 API。
4. **面向多人跨会话协作的规范体系**
   - 全局协作宪章见 [AGENTS.md](./AGENTS.md)。
   - 每个业务子模块根目录下均配有独立的 `README.md` 上下文说明文档。

## 🚀 快速启动

```bash
# 安装依赖
npm install

# 启动本地热更新开发服务器 (HMR)
npm run dev

# 类型检查与生产构建验证
npm run build

# 查看今日 / 近一周规范化 Git 变更报告
npm run log:today
npm run log:week
```
