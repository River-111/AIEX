import { useState } from 'react';
import { Power, RotateCcw, Settings2, ShieldCheck, Trash2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMarketStore } from '@/shared/binance/marketStore';
import { cn, formatSignedUsd } from '@/shared/lib/cn';
import { listItemVariants, springGentle } from '@/shared/motion/presets';
import { useNewsStore } from '@/shared/news-feed/newsStore';
import { calcPositionMetrics, usePaperStore } from '@/shared/paper-engine/paperStore';
import { getActiveMacroWindow, getTodayStart } from './autoTraderEngine';
import {
  type AutoTraderConfig,
  type AutoTraderLogLevel,
  type RiskProfile,
  useAutoTraderStore,
} from './autoTraderStore';

const RISK_OPTIONS: { value: RiskProfile; label: string }[] = [
  { value: 'LOW', label: '稳健' },
  { value: 'MEDIUM', label: '均衡' },
  { value: 'HIGH', label: '激进' },
];

const LEVEL_STYLE: Record<AutoTraderLogLevel, { label: string; className: string }> = {
  EXEC: { label: '执行', className: 'bg-ai/20 text-ai' },
  SKIP: { label: '跳过', className: 'bg-secondary text-muted-foreground' },
  RISK: { label: '风控', className: 'bg-warning/20 text-warning' },
  INFO: { label: '信息', className: 'bg-secondary text-foreground/80' },
};

function NumField(props: {
  label: string;
  field: keyof AutoTraderConfig;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
}) {
  const { label, field, step = 1, min = 0, max, suffix } = props;
  const value = useAutoTraderStore((s) => s.config[field]) as number;
  const updateConfig = useAutoTraderStore((s) => s.updateConfig);

  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] text-muted-foreground">{label}</span>
      <div className="flex items-center rounded-md bg-background/80 ring-1 ring-border focus-within:ring-ring">
        <input
          type="number"
          value={value}
          step={step}
          min={min}
          max={max}
          onChange={(e) => {
            const n = parseFloat(e.target.value);
            if (!Number.isFinite(n)) return;
            const clamped = Math.max(min, max !== undefined ? Math.min(max, n) : n);
            updateConfig({ [field]: clamped } as Partial<AutoTraderConfig>);
          }}
          className="w-full min-w-0 bg-transparent px-2 py-1 text-[11px] text-foreground font-tabular focus:outline-none"
        />
        {suffix && <span className="pr-2 text-[10px] text-muted-foreground">{suffix}</span>}
      </div>
    </label>
  );
}

export function AutoTraderCard() {
  const running = useAutoTraderStore((s) => s.running);
  const lastTickAt = useAutoTraderStore((s) => s.lastTickAt);
  const config = useAutoTraderStore((s) => s.config);
  const logs = useAutoTraderStore((s) => s.logs);
  const start = useAutoTraderStore((s) => s.start);
  const stop = useAutoTraderStore((s) => s.stop);
  const updateConfig = useAutoTraderStore((s) => s.updateConfig);
  const resetConfig = useAutoTraderStore((s) => s.resetConfig);
  const clearLogs = useAutoTraderStore((s) => s.clearLogs);

  const positions = usePaperStore((s) => s.positions);
  const tradeHistory = usePaperStore((s) => s.tradeHistory);
  const tickers = useMarketStore((s) => s.tickers);
  // 订阅日历以便加载后刷新窗口状态；行情订阅本身会让组件持续重渲染，窗口随时间自动进出
  useNewsStore((s) => s.calendarEvents);
  const macroWindow = getActiveMacroWindow();

  const [showSettings, setShowSettings] = useState(false);

  const todayStart = getTodayStart();
  const todayExecCount = logs.filter((l) => l.level === 'EXEC' && l.time >= todayStart).length;
  const todayRealized = tradeHistory
    .filter((r) => r.source === 'AI_AGENT' && r.timestamp >= todayStart && r.realizedPnl !== undefined)
    .reduce((acc, r) => acc + (r.realizedPnl ?? 0), 0);
  const aiPositions = positions.filter((p) => p.source === 'AI_AGENT');
  const aiFloating = aiPositions.reduce((acc, p) => {
    const t = tickers[p.symbol];
    const px = Number.isFinite(t?.lastPrice) ? t.lastPrice : p.entryPrice;
    return acc + calcPositionMetrics(p, px).unrealizedPnl;
  }, 0);
  const lossBudgetLeft = Math.max(0, config.dailyLossLimit + Math.min(0, todayRealized));

  return (
    <div className="mt-3 flex min-h-[160px] flex-1 flex-col rounded-lg border border-border bg-muted/60 p-3">
      {/* 标题 + 启停 */}
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <span
              className={cn(
                'h-1.5 w-1.5 shrink-0 rounded-full',
                running ? 'bg-buy animate-pulse' : 'bg-muted-foreground/60'
              )}
            />
            AI 自动交易 · 新闻主线 + 巨鲸验证
          </div>
          <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
            {running
              ? `监听中 · 上次扫描 ${
                  lastTickAt
                    ? new Date(lastTickAt).toLocaleTimeString('zh-CN', { hour12: false })
                    : '--'
                }`
              : `冲击度 ≥ ${config.minImpact} 且置信度 ≥ ${config.minConfidence}% 时自动下单`}
          </p>
          {macroWindow && (
            <p className="mt-1 truncate rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
              ⚡ 重大数据窗口：{macroWindow.countryLabel} {macroWindow.titleZh ?? macroWindow.title}
              {' · '}
              {new Date(macroWindow.timestamp).toLocaleTimeString('zh-CN', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              })}
              （15 秒波动 ≥ 0.3% 即触发）
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowSettings((v) => !v)}
            title="自动交易参数"
            className={cn(
              'rounded-md p-1.5 transition-colors cursor-pointer',
              showSettings
                ? 'bg-secondary text-foreground'
                : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
            )}
          >
            <Settings2 className="h-3.5 w-3.5" />
          </button>
          <motion.button
            whileTap={{ scale: 0.96 }}
            type="button"
            onClick={() => (running ? stop() : start())}
            className={cn(
              'flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer',
              running
                ? 'bg-sell/15 text-sell ring-1 ring-sell/40 hover:bg-sell/25'
                : 'bg-primary text-primary-foreground hover:bg-primary/90'
            )}
          >
            <Power className="h-3 w-3" />
            {running ? '停止' : '启动'}
          </motion.button>
        </div>
      </div>

      {/* 自主交易模块开关：🧠 新闻宏观 + 📈 K线指标巡航 + 🐋 聪明钱否决门 */}
      <div className="mb-2 grid grid-cols-3 gap-1">
        <button
          type="button"
          onClick={() => updateConfig({ enableMacroHunter: !config.enableMacroHunter })}
          className={cn(
            'flex items-center justify-between rounded-md px-1.5 py-1 text-[10px] font-medium ring-1 transition-colors cursor-pointer',
            config.enableMacroHunter
              ? 'bg-buy/10 text-foreground ring-buy/35'
              : 'bg-background/50 text-muted-foreground ring-border'
          )}
        >
          <span className="truncate">🧠 新闻</span>
          <span className={config.enableMacroHunter ? 'text-buy' : 'text-muted-foreground/70'}>
            {config.enableMacroHunter ? '开' : '关'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => updateConfig({ enableTechScanner: !(config.enableTechScanner ?? true) })}
          title="每 3 分钟自动扫描 BTC/ETH/SOL 15m K线与 EMA/RSI/布林/量比，发现结构后交给 DeepSeek 自主决策开单"
          className={cn(
            'flex items-center justify-between rounded-md px-1.5 py-1 text-[10px] font-medium ring-1 transition-colors cursor-pointer',
            (config.enableTechScanner ?? true)
              ? 'bg-buy/10 text-foreground ring-buy/35'
              : 'bg-background/50 text-muted-foreground ring-border'
          )}
        >
          <span className="truncate">📈 K线巡航</span>
          <span className={(config.enableTechScanner ?? true) ? 'text-buy' : 'text-muted-foreground/70'}>
            {(config.enableTechScanner ?? true) ? '开' : '关'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => updateConfig({ enableSmartMoney: !config.enableSmartMoney })}
          title="开启后：Hyperliquid 巨鲸反向强共识时一票否决不开单，同向共识时提高置信度"
          className={cn(
            'flex items-center justify-between rounded-md px-1.5 py-1 text-[10px] font-medium ring-1 transition-colors cursor-pointer',
            config.enableSmartMoney
              ? 'bg-ai/15 text-foreground ring-ai/40'
              : 'bg-background/50 text-muted-foreground ring-border'
          )}
        >
          <span className="truncate">🐋 巨鲸门</span>
          <span className={config.enableSmartMoney ? 'text-ai' : 'text-muted-foreground/70'}>
            {config.enableSmartMoney ? '开' : '关'}
          </span>
        </button>
      </div>

      {/* 今日统计 */}
      <div className="mb-2.5 grid grid-cols-3 gap-1.5 rounded-md bg-background/70 p-2 text-[11px] font-tabular">
        <div>
          <div className="text-muted-foreground/80">今日自动执行</div>
          <div className="font-medium text-foreground">{todayExecCount} 次</div>
        </div>
        <div>
          <div className="text-muted-foreground/80">AI 已实现 / 浮动</div>
          <div className="font-medium">
            <span className={todayRealized >= 0 ? 'text-buy' : 'text-sell'}>
              {formatSignedUsd(todayRealized)}
            </span>
            <span className="mx-0.5 text-muted-foreground/60">/</span>
            <span className={aiFloating >= 0 ? 'text-buy' : 'text-sell'}>
              {formatSignedUsd(aiFloating)}
            </span>
          </div>
        </div>
        <div>
          <div className="text-muted-foreground/80">止损额度剩余</div>
          <div className="font-medium text-foreground">{lossBudgetLeft.toFixed(0)} U</div>
        </div>
      </div>

      {/* 参数设置 */}
      <AnimatePresence initial={false}>
        {showSettings && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={springGentle}
            className="overflow-hidden"
          >
            <div className="mb-2.5 space-y-2 rounded-md border border-border bg-background/50 p-2.5">
              <div className="flex flex-col gap-1">
                <span className="text-[10px] text-muted-foreground">风险偏好（对应 AI 方案）</span>
                <div className="grid grid-cols-3 gap-1 rounded-md bg-background/80 p-0.5 ring-1 ring-border">
                  {RISK_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => updateConfig({ riskProfile: opt.value })}
                      className={cn(
                        'rounded py-1 text-[11px] font-medium transition-colors cursor-pointer',
                        config.riskProfile === opt.value
                          ? 'bg-secondary text-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <NumField label="单笔最大亏" field="riskPerTradeUsd" step={50} min={20} max={5000} suffix="U" />
                <NumField label="最大杠杆" field="maxLeverage" min={2} max={50} suffix="x" />
                <NumField label="救援阈值" field="rescueMinImpact" step={0.1} min={7.5} max={10} />
                <NumField label="最低冲击度" field="minImpact" step={0.5} max={10} />
                <NumField label="巨鲸否决阈值" field="smartMoneyMinConsensus" min={55} max={95} suffix="%" />
                <NumField label="最低置信度" field="minConfidence" max={95} suffix="%" />
                <NumField label="同币冷却" field="cooldownMin" suffix="分" />
                <NumField label="日内止损" field="dailyLossLimit" step={100} suffix="U" />
                <NumField label="挂单超时" field="limitOrderTtlMin" min={1} suffix="分" />
              </div>

              <div className="space-y-1.5 pt-0.5">
                <label className="flex items-center gap-1.5 text-[11px] text-buy cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.enablePartialTp}
                    onChange={(e) => updateConfig({ enablePartialTp: e.target.checked })}
                    className="accent-buy"
                  />
                  🛡️ 利润守护者：浮盈 1R 自动落袋 50% + 剩余止损移至保本
                </label>
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-[11px] text-foreground/80 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.autoRescue}
                      onChange={(e) => updateConfig({ autoRescue: e.target.checked })}
                      className="accent-foreground"
                    />
                    仅核弹级反向快讯（≥{config.rescueMinImpact}）自动平 AI 仓
                  </label>
                  <button
                    type="button"
                    onClick={resetConfig}
                    className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" /> 恢复默认
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 决策日志 */}
      <div className="mb-1 flex items-center justify-between text-[10px] text-muted-foreground">
        <span>决策日志</span>
        {logs.length > 0 && (
          <button
            type="button"
            onClick={clearLogs}
            className="flex items-center gap-0.5 hover:text-foreground cursor-pointer"
          >
            <Trash2 className="h-3 w-3" /> 清空
          </button>
        )}
      </div>
      <div className="min-h-[84px] flex-1 space-y-1 overflow-y-auto pr-0.5">
        {logs.length === 0 ? (
          <div className="py-3 text-center text-[11px] text-muted-foreground/80">
            启动后，每条决策（开仓 / 跳过原因 / 风控）都会记录在这里
          </div>
        ) : (
          <AnimatePresence initial={false}>
            {logs.slice(0, 20).map((log) => (
              <motion.div
                key={log.id}
                variants={listItemVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className="flex items-start gap-1.5 text-[11px] leading-snug"
              >
                <span className="shrink-0 pt-px text-[10px] text-muted-foreground/70 font-tabular">
                  {new Date(log.time).toLocaleTimeString('zh-CN', { hour12: false })}
                </span>
                <span
                  className={cn(
                    'shrink-0 rounded px-1 text-[10px] font-medium',
                    LEVEL_STYLE[log.level].className
                  )}
                >
                  {LEVEL_STYLE[log.level].label}
                </span>
                <span className="min-w-0 text-foreground/80">
                  {log.symbol && (
                    <span className="mr-1 font-medium text-foreground">
                      {log.symbol.replace('USDT', '')}
                    </span>
                  )}
                  {log.message}
                </span>
              </motion.div>
            ))}
          </AnimatePresence>
        )}
      </div>

      <p className="mt-2 flex items-center gap-1 text-[10px] text-muted-foreground/70">
        <ShieldCheck className="h-3 w-3" />
        仅在本地模拟账户撮合，不会向真实交易所下单 · 刷新页面后保持运行
      </p>
    </div>
  );
}
