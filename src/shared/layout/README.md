# 工作台模块显隐状态 (`src/shared/layout`)

## 1. 模块职责
集中管理工作台页面与交易模块显隐，模块配置自动保存到 `localStorage`（键名：`ai-futures-modules-v1`）。

## 2. 核心状态与方法 (`useLayoutStore`)
- `activePage`: 当前页面，包括 `terminal`（交易）、`news`（资讯）、`backtest`（回测）、`brain`（大脑）和 `lab`（蜂鸟）。
- `modules`: 各模块布尔显隐映射，默认全部开启。
- `toggleModule(key)` / `setModuleVisible(key, visible)`: 切换指定模块显隐（内置保护：至少保留 1 个可见模块）。
- `resetModules()`: 一键恢复全部模块显示。

## 3. 交互关键点
- 左侧导航通过 `setActivePage(page)` 在当前标签页切换视图并更新 URL。布局壳层用 `getPageFromUrl()` 处理直接访问与浏览器前进、后退。
- 资讯页展示快讯和本周经济日历。切到其他页面时，交易台保留面板状态和数据订阅。

## 4. 对外接口与待办扩展
- `useLayoutStore`、`getPageFromUrl`、`WORKSPACE_MODULES`、`WorkspaceModuleKey` 供布局壳层、导航与模块管理使用。
