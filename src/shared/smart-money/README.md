# Hyperliquid 聪明钱真实数据底座 (`src/shared/smart-money`)

## 1. 模块职责
免 API Key 直连 **Hyperliquid** 公开链上排行榜与实时持仓接口，筛选月度真实盈利前 18 名顶级交易员，聚合计算他们在 `BTC / ETH / SOL` 永续合约上的实时多空真金白银共识，为左侧「聪明钱」视图与右侧 **🐋 聪明钱捕手** 自动策略提供真实链上信号源。

## 2. 真实公开接口（均经 `vite.config.ts` 本地代理免 CORS）
- `/proxy-hl-leaderboard` ➔ `https://stats-data.hyperliquid.xyz/Mainnet/leaderboard`（本地缓存 10 分钟，筛选 `accountValue ≥ 50,000 U` 且月度盈利靠前的活跃地址）。
- `/proxy-hl-info` ➔ `POST https://api.hyperliquid.xyz/info`（`type: "clearinghouseState"`，实时查询每位顶级交易员当前持仓方向、名义价值、开仓均价、杠杆与未实现盈亏）。
