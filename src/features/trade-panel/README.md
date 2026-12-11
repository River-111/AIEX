# 手动合约下单面板 (`src/features/trade-panel`)

## 1. 业务职责
提供手动开仓下单交互（市价委托 / 限价委托、杠杆调节、仓位比例快捷计算、止盈止损设置），将委托单送入本地虚拟撮合引擎。

## 2. 核心数据与状态流
- **价格获取**：市价开多默认取盘口卖一价 (`asks[0].price`)，市价开空默认取买一价 (`bids[0].price`)，贴近真实交易所滑点规则。
- **下单执行**：调用 `usePaperStore.getState().placeOrder({ ..., source: 'MANUAL' })`。

## 3. 交互与动效关键点
- 面板标题带箭头，**默认收起**（收起时只显示标题与可用余额），点击展开/收起；展开状态记忆在 `localStorage`（键 `ai-futures-trade-panel-expanded`）。箭头旋转用 `springSnappy`，表单高度折叠用 `springGentle`。
- 委托类型胶囊使用 `motion` 的 `layoutId` 共享动画。
- 限价输入框与止盈止损面板使用 `AnimatePresence` 实现平滑高度折叠。

## 4. 对外接口 & 待办扩展
- 对外唯一导出：`<TradePanel />`。
- 待办扩展：增加“只减仓 (Reduce-Only)”选项与分批止盈设置。
