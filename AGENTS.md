# AGENTS.md · AI 协作与项目工程宪章

> 本文档是所有开发者及其 AI 编程助手（跨不同独立会话）的**全局共享上下文与行动准则**。在阅读或修改仓库代码前，请严格遵守以下规范。

---

## 1. 项目背景与核心机制

- **业务定位**：**AI 永续合约交易演示终端（AI Futures Trading Demo）**。
- **免开户数据方案**：
  - **真实市场行情**：直连币安 U 本位合约免鉴权公开接口（REST 代理 `/binance-fapi` + WebSocket `wss://fstream.binance.com`），并在无外网环境下自动无缝降级至本地高仿真行情流（见 `src/shared/binance/`）。**严禁在前端硬编码任何真实交易所私钥（API Secret）。**
  - **本地虚拟撮合（Paper Trading）**：无论是人工手动下单还是 AI 策略触发，统一通过 `src/shared/paper-engine/paperStore.ts` 按当前实时市场价格完成撮合、保证金扣除、止盈止损触发与动态盈亏（PnL）结算。

---

## 2. 技术栈硬性约束

- **框架底座**：Vite 6 + React 19 + TypeScript（开启 `strict` 严格模式，提交前必须确保 `npm run build` 零报错）。
- **样式方案**：Tailwind CSS v4（CSS-first，入口 `src/index.css`）。动态类名合并统一使用 `@/shared/lib/cn` 中的 `cn()`；所有跳动的价格/盈亏数字容器必须添加 `.font-tabular` 防止布局抖动。
- **主题配色**：采用 **shadcn/ui 语义化 CSS 变量**（neutral 暗色，变量定义在 `src/index.css`，配置见 `components.json`）。组件中**只允许使用语义类名**：`bg-background` / `bg-card` / `bg-popover` / `bg-muted` / `bg-secondary` / `bg-accent`、`text-foreground` / `text-muted-foreground`、`border-border` / `ring-ring`，交易专用色 `buy`（涨/多）、`sell`（跌/空）、`warning`（警示）、`ai`（AI 标识）。**禁止再直接写 `slate` / `emerald` / `rose` 等原始色板或 hex 色值**。后续如需 shadcn 组件，执行 `npx shadcn@latest add <组件>`，会生成到 `src/shared/ui/`。
- **动效方案**：统一使用 `motion/react`（`motion` 包，**不要安装已废弃的旧包名 `framer-motion`**），优先复用 `@/shared/motion/presets` 中的弹簧与过渡预设。
- **状态管理**：使用 `zustand` 管理跨模块共享的行情与虚拟交易状态；单面板内部 UI 状态使用 React `useState`。

---

## 3. 目录架构与多人防冲突隔离规则

项目采用 **Feature-Sliced（按交易台子业务域物理隔离）** 架构，确保多人在同一交易页面并行开发、定期 Git 合并时互不冲突：

```text
src/
├── app/                    # 页面顶层可拖拽分栏布局壳层 (App.tsx，基于 shared/ui/resizable)，尽量少改动
├── shared/                 # 跨业务公共底座
│   ├── ui/                 # shadcn/ui 组件（如 resizable 可拖拽分栏）
│   ├── binance/            # 币安公开行情网关 & 本地仿真流 (+ README.md)
│   ├── news-feed/          # 实时快讯情报源 & 经济日历底座 (+ README.md)
│   ├── smart-money/        # Hyperliquid 顶级交易员真实榜单与持仓共识 (+ README.md)
│   ├── llm/                # DeepSeek 官方大模型语义研判与本地 Key 管理 (+ README.md)
│   ├── paper-engine/       # 虚拟账户与本地撮合引擎 (+ README.md)
│   ├── motion/             # 全局统一 Motion 动效预设
│   └── lib/                # 工具与格式化函数
└── features/               # 交易台子业务模块（多人协作主战场）
    ├── market-header/      # 顶部币种切换、行情概览与数据源开关 (+ README.md)
    ├── news-radar/         # 左侧 Watcher 风格实时 AI 情报雷达 (+ README.md)
    ├── chart-panel/        # K 线主图面板 (+ README.md)
    ├── orderbook/          # 盘口深度与逐笔成交 (+ README.md)
    ├── ai-copilot/         # AI 多方案策略决策引擎与自动托管 (+ README.md)
    ├── neural-brain/       # 独立 AI 大脑神经中枢全景可视化页 (+ README.md)
    ├── hummingbird-lab/    # 独立 Three.js 3D 数字蜂鸟实验室 (+ README.md)
    ├── trade-panel/        # 手动市价/限价合约下单面板 (+ README.md)
    └── positions/          # 底部持仓、委托与历史记录面板 (+ README.md)
```

### 架构红线
1. **严禁跨 `features` 私有深层引用**：`features/A` 不得直接导入 `features/B/xxx.tsx`。每个业务模块只通过 `index.ts` 对外暴露顶层组件；跨模块联动一律通过 `src/shared/` 下的 Store 完成。
2. **新增业务模块必配 `README.md`**：在 `src/features/` 下新建任何业务目录时，必须同步创建该目录的 `README.md`。

---

## 4. AI 跨会话工作流指令（必读）

由于团队多人协作且各自使用独立的 AI 会话，AI 助手在每次任务中**必须执行以下三步闭环**：

1. **动工前先读上下文**：
   - 运行 `npm run log:today` 或 `git log -n 10 --oneline` 快速了解队友近期合并的改动。
   - 修改任何 `src/features/<module>` 或 `src/shared/<module>` 前，**必须先读取该目录下的 `README.md`**。
2. **编码中守住边界**：
   - 只修改当前任务所属模块的文件，避免顺手格式化无关模块导致队友 Git 合并冲突。
3. **完工后同步文档**：
   - 若本次修改变更了模块的**核心状态字段、交互逻辑、动效行为或对外接口**，**必须在提交前同步更新对应业务目录下的 `README.md`**（保持简洁，包含：业务职责、数据流、交互关键点、待办扩展四节）。

---

## 5. Git 规范化提交与每日变更追踪

项目**不维护手工编辑的单文件每日流水账**（避免多人合并冲突），统一使用 **Conventional Commits** 记录变更，并通过内置脚本随时生成每日/每周变更报告。

### Commit Message 格式
```text
<type>(<scope>): <简明中文或英文摘要>

- 关键改动点 1（说明改了什么以及原因）
- 关键改动点 2
```

- **常用 `<type>`**：
  - `feat`: 新增功能或交互动效
  - `fix`: 修复 Bug 或计算偏差
  - `refactor`: 重构代码结构（不改变外部行为）
  - `docs`: 更新 `AGENTS.md` 或业务目录 `README.md`
  - `style` / `chore`: 样式微调或构建脚本调整
- **标准 `<scope>`（对应模块名）**：
  `news-radar` | `news-feed` | `ai-copilot` | `chart-panel` | `orderbook` | `trade-panel` | `positions` | `market-header` | `binance` | `paper-engine` | `global`

### 查看变更日志命令
- 查看今日团队变更：`npm run log:today`
- 查看近 7 天变更汇总：`npm run log:week`
