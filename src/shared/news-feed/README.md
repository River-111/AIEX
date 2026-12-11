# 共享真实快讯与经济日历底座 (`src/shared/news-feed`)

## 1. 模块职责
统一拉取并解析真实公开 RSS 快讯源与 ForexFactory 全球宏观经济日历 JSON，为资讯页、交易台情报雷达与 `ai-copilot` 决策引擎提供共享情报状态。

## 1.1 焦点与去重规则
- 快讯 ID 由「来源 + 标题哈希」生成，RSS 刷新后保持稳定（不能用列表序号）。
- **高危快讯自动抢占**：每次刷新若出现**新的**、影响指数 ≥ `AUTO_FOCUS_MIN_IMPORTANCE`（80）、发布 30 分钟内的快讯，自动设为 `selectedNewsId` 并记录 `autoFocusedId`，右侧 AI 随之重算。首次加载只聚焦、不标记为新抢占。
- 方向判定额外识别宏观措辞：「通胀超预期 / 鹰派 / 加息」判为利空，「通胀降温 / 鸽派 / 降息」判为利好（对加密资产而言）。
- `injectSignalEvent`：供自动交易注入由真实价格脉冲生成的 `sig-` 信号；`sig-` 与 `cal-focus-` 条目在刷新时保留，但不显示在快讯列表中。

## 2. 真实数据通道（均经 `vite.config.ts` 本地代理免 CORS）
- `/proxy-gnews-wire` ➔ Google News 聚合 `Bloomberg (BBG)`、`Reuters (RTRS)`、`Financial Times (FT)`、`CNBC`、`AP` 过去 24 小时真实头条
- `/proxy-panews` ➔ `https://www.panewslab.com/rss.xml`
- `/proxy-coindesk` ➔ `https://www.coindesk.com/arc/outboundfeeds/rss/`
- `/proxy-cointelegraph` ➔ `https://cointelegraph.com/rss`
- `/proxy-calendar` ➔ `https://nfs.faireconomy.media/ff_calendar_thisweek.json`（前端缓存 15 分钟，防止触发源站 5 分钟限频）

## 3. 交互与对外接口
- 资讯页打开或交易台情报雷达启用时，应用壳层启动初始化加载与每 30 秒一次的快讯刷新。
- `useNewsStore` 提供加载状态、数据、语言切换和研判焦点，跳过同一数据源正在进行的重复请求。
- `translatingNewsIds` 标记本批尚未完成的英文快讯，成功和失败时都移除标记。

## 4. 待办扩展
- 按数据源能力扩展历史日期和实际公布值。
