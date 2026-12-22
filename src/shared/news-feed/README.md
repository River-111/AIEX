# 共享真实快讯与经济日历底座 (`src/shared/news-feed`)

## 1. 模块职责
统一拉取并解析真实公开 RSS 快讯源与 ForexFactory 全球宏观经济日历 JSON，为资讯页、交易台情报雷达与 `ai-copilot` 决策引擎提供共享情报状态。

## 1.1 焦点与去重规则
- `scoringDetails` 记录本地标题命中的催化词、关联标的、时效和多空关键词，配合 `impactBreakdown` 核对四项分数。DeepSeek 重评时替换为模型的评分区间、原始值和说明，不沿用本地分项。
- 原文标题经 `headlineKey` 统一全半角、大小写、空白及常见标点后跨源去重，保留正负号、小数和百分比。优先展示媒体直链，同类来源取较新报道。ID 使用归一化标题哈希，来源切换时保持稳定。在连续刷新里已收录的快讯沿用首次收录时间，供界面核对收录与发布时间。直连 RSS 的 description 或 content:encoded 提取为可选纯文本 summary，最多保留 480 字，标题评分与去重不使用摘要。
- **高危快讯自动抢占**：每次刷新若出现**新的**、影响指数 ≥ `AUTO_FOCUS_MIN_IMPORTANCE`（80）、发布 30 分钟内的快讯，自动设为 `selectedNewsId` 并记录 `autoFocusedId`，右侧 AI 随之重算。首次加载只聚焦、不标记为新抢占。
- 方向判定额外识别宏观措辞：「通胀超预期 / 鹰派 / 加息」判为利空，「通胀降温 / 鸽派 / 降息」判为利好（对加密资产而言）。
- `injectSignalEvent`：供自动交易注入由真实价格脉冲生成的 `sig-` 信号；`sig-` 与 `cal-focus-` 条目在刷新时保留，但不显示在快讯列表中。

## 2. 真实数据通道（均经 `vite.config.ts` 本地代理免 CORS）
新闻源、日历和翻译服务分别处理 HTTP 429。按 Retry-After 暂停该来源，缺省 5 分钟，同标签页刷新后继续生效。翻译先发送一条请求再启动并发。

- `/proxy-gnews-wire` ➔ Google News 聚合 `Bloomberg (BBG)`、`Reuters (RTRS)`、`Financial Times (FT)`、`CNBC`、`AP` 过去 24 小时真实头条
- `/proxy-panews` ➔ `https://www.panewslab.com/rss.xml`
- `/proxy-coindesk` ➔ `https://www.coindesk.com/arc/outboundfeeds/rss/`
- `/proxy-cointelegraph` ➔ `https://cointelegraph.com/rss`
- `/proxy-calendar` ➔ `https://nfs.faireconomy.media/ff_calendar_thisweek.json`（前端缓存 15 分钟，防止触发源站 5 分钟限频）

## 3. 交互与对外接口
- 资讯页打开、交易台情报雷达启用或自动交易正在监听新闻时，应用壳层启动初始化加载与每 10 秒一次的快讯刷新。Google News 先按发布时间倒序排列，再截取各自的条数上限。
- 各源并行请求并重新验证缓存，单源超时 5 秒。部分源失败或返回空列表时沿用该源最近 5 分钟内的成功结果，全部失败则保留当前列表并提示错误。
- `useNewsStore` 提供加载状态、数据、语言切换和研判焦点，跳过同一数据源正在进行的重复请求。
- 交易台快讯和资讯页跟随侧栏的全站语言设置。快讯按所选语言请求译文，等待或翻译失败时显示来源原文。内部交易信号不送入英文标题翻译。
- `translatingNewsIds` 标记本批尚未完成的英文快讯，成功和失败时都移除标记。

## 4. 待办扩展
- 按数据源能力扩展历史日期和实际公布值。
