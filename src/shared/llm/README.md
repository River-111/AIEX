# DeepSeek 大模型推理层 (`src/shared/llm`)

## 1. 模块职责
通过本地 Vite 代理 `/proxy-deepseek` 直连 DeepSeek 官方 API（`https://api.deepseek.com/chat/completions`），结合「突发快讯语义 + Hyperliquid 聪明钱共识 + 币安实时盘面 + 当前持仓」输出严格 JSON 交易意图（`LONG` / `SHORT` / `HOLD` / `CLOSE_POSITION`、置信度、中文推理依据与逻辑失效条件）。

## 2. 安全与架构红线
- 用户 API Key 仅存储在本地浏览器 `localStorage`（键名 `ai-futures-deepseek-v1`），严禁写入代码仓库。
- **大模型输出方向、语义理由与建议基准杠杆 (`suggestedLeverage`, 3~15x)**，不直接决定下单数量；最终杠杆与仓位均由下游确定性风控代码按风险档位、ATR 强平缓冲与用户上限硬裁剪后执行。
- 内置 5 分钟内存缓存，同一币种+同一新闻+同一持仓状态不重复消耗 Token。
