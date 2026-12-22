import { useEffect, useState } from 'react';
import {
  Activity, ArrowDownRight, ArrowRight, ArrowUpRight, ChevronRight, Compass, FlaskConical,
  Gauge, Radar, ScanLine, ShieldCheck, ShieldPlus, Sparkles,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { cn, formatPrice } from '@/shared/lib/cn';
import { springSnappy } from '@/shared/motion/presets';
import { usePaperStore, type Position } from '@/shared/paper-engine/paperStore';
import { useAutoTraderStore } from './autoTraderStore';
import { actionLabels, lastClosedBar, observePosition, usePositionReviews, type ReviewSnapshot } from './positionManager';
import { previewScenarios } from './positionPreview';
import { PositionRecap } from './PositionRecap';
import { ReviewChart } from './ReviewChart';

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const trends = {
  UP: { Icon: ArrowUpRight, text: '看涨', color: 'text-buy' },
  DOWN: { Icon: ArrowDownRight, text: '看跌', color: 'text-sell' },
  FLAT: { Icon: ArrowRight, text: '震荡', color: 'text-muted-foreground' },
};
const tabs = ['持仓跟踪', '场景预演', '交易复盘'] as const;
type Tab = typeof tabs[number];

function ReviewCard({ position, snapshot, example = false }: {
  position: Position; snapshot: ReviewSnapshot; example?: boolean;
}) {
  const { price, decision, executed } = snapshot;
  const { action, r, stop, reason, next } = decision;
  const { symbol, side, stopLoss, takeProfit } = position;
  const caution = action === 'EXIT' || action === 'REDUCE';
  const format = (p?: number) => p ? formatPrice(p, symbol) : '—';
  const before = snapshot.initialStop;
  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-xl border border-border bg-linear-to-b from-ai/8 via-background/50 to-background/40">
        <div className="font-tabular flex flex-wrap items-center gap-1.5 px-3 pt-2.5">
          <strong className="text-[13px] tracking-tight">{symbol}</strong>
          <span className={cn('rounded px-1 py-0.5 text-[10px] font-medium', side === 'LONG' ? 'bg-buy/12 text-buy' : 'bg-sell/12 text-sell')}>
            {side === 'LONG' ? '多' : '空'} {position.leverage}×
          </span>
          <span className="text-[10px] text-muted-foreground">5m</span>
          <span title="研判价与开仓价的有利价差 ÷ 初始止损距离，不含杠杆和费用"
            className={cn('ml-auto text-[14px] font-semibold', r >= 0 ? 'text-buy' : 'text-sell')}>
            {r > 0 ? '+' : ''}{r.toFixed(2)} R
          </span>
        </div>
        <ReviewChart position={position} snapshot={snapshot} />
        <div className="font-tabular mx-2 mb-2 grid grid-cols-4 gap-0.5 rounded-lg bg-card/90 py-1.5" aria-label="多周期趋势">
          {(['4h', '1h', '15m', '5m'] as const).map(frame => {
            const { Icon, text, color } = trends[decision.trends[frame]];
            return (
              <div key={frame} className="flex flex-col items-center gap-0.5 border-r border-border text-[10px] last:border-none @min-[350px]/trader:flex-row @min-[350px]/trader:justify-center">
                <span className="text-muted-foreground">{frame}</span>
                <span className={cn('flex items-center font-medium', color)}><Icon size={13} />{text}</span>
              </div>
            );
          })}
        </div>
      </div>
      <div aria-live="polite" className="px-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Sparkles className={cn('size-4', caution ? 'text-warning' : 'text-ai')} />
          <strong className="text-[13px]">{actionLabels[action]}</strong>
          {stop && <span className="font-tabular text-xs font-medium text-ai">至 {format(stop)}</span>}
          <span className="ml-auto text-[10px] text-muted-foreground">
            {example ? '模拟判断' : <>{clock.format(snapshot.time)} · {executed ? '已执行' : action === 'HOLD' ? '无操作' : '未执行'}</>}
          </span>
        </div>
        <p className="mt-1 text-[12px] leading-relaxed text-foreground/85">{reason}</p>
        <div className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
          <Compass className="mt-0.5 size-3.5 shrink-0 text-ai" />
          <span>{next}</span>
        </div>
      </div>
      <dl className="font-tabular grid grid-cols-3 gap-1.5 border-y border-border py-2.5 text-[10px] text-muted-foreground [overflow-wrap:anywhere]">
        {[
          ['初始止损', format(before)], [action === 'EXIT' ? '退出参考价' : '当前止损', format(action === 'EXIT' ? price : stopLoss)], ['原定止盈', format(takeProfit)],
        ].map(([title, value]) => <div key={title}><dt>{title}</dt><dd className="mt-0.5 text-xs font-medium text-foreground">{value}</dd></div>)}
      </dl>
      <p className="font-tabular text-[10px] leading-relaxed text-muted-foreground">
        {position.partialTpTaken && '已在 1R 分批止盈，当前跟踪剩余仓位。'}
        1R = 开仓价与初始止损的距离。图中为 5 分钟收盘价与研判时价格，R 倍数未计手续费。
      </p>
    </div>
  );
}

function Preview({ onTrack }: { onTrack: () => void }) {
  const [scene, setScene] = useState(1);
  const current = previewScenarios[scene];
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
        <FlaskConical size={13} className="text-ai" /> 独立模拟场景 · 不会下单或写入账户
      </div>
      <div role="group" aria-label="行情场景" className="grid grid-cols-4 gap-1 rounded-[10px] bg-background/70 p-1">
        {previewScenarios.map(({ label }, i) => (
          <button key={label} type="button" aria-pressed={i === scene} onClick={() => setScene(i)}
            className={cn('cursor-pointer rounded-[7px] py-1.5 text-[11px] font-medium transition-colors focus-visible:outline-ring',
              i === scene ? 'bg-ai/15 text-ai ring-1 ring-inset ring-ai/25' : 'text-muted-foreground hover:text-foreground')}>
            {label}
          </button>
        ))}
      </div>
      <ReviewCard {...current} example />
      <button type="button" onClick={onTrack}
        className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-lg bg-secondary py-2 text-xs text-foreground hover:text-ai focus-visible:outline-ring">
        查看跟踪与执行设置 <ChevronRight size={14} />
      </button>
    </div>
  );
}

function ExecutionSettings() {
  const enabled = useAutoTraderStore(s => s.config.managePositions);
  const running = useAutoTraderStore(s => s.running);
  const halted = usePaperStore(s => s.aiHalted);
  const update = useAutoTraderStore(s => s.updateConfig);
  const reduced = useReducedMotion();
  return (
    <div className="rounded-xl border border-ai/20 bg-linear-to-r from-ai/10 to-ai/3 px-3 py-2.5">
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5 text-xs font-semibold"><ShieldPlus size={15} className="text-ai" />自动执行持仓管理</div>
        <button type="button" aria-label="自动执行持仓管理" role="switch" aria-checked={enabled} onClick={() => update({ managePositions: !enabled })}
          className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[10px] text-muted-foreground focus-visible:outline-ring">
          {enabled ? halted || !running ? '待运行' : '已开启' : '仅观察'}
          <span aria-hidden className={cn('w-7 rounded-full p-0.5', enabled ? 'bg-ai' : 'bg-muted-foreground/40')}>
            <motion.span className="block size-3 rounded-full bg-background" initial={false}
              animate={{ x: enabled ? 12 : 0 }} transition={reduced ? { duration: 0 } : springSnappy} />
          </span>
        </button>
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
        仅管理开启期间提交的自动单。自动交易运行时，每 5 分钟可收紧止损、减仓一次（约 1/3）或反转平仓。关闭后保留已有止损。
      </p>
    </div>
  );
}

function CurrentReview({ position }: { position: Position }) {
  const cached = usePositionReviews(s => s.byId[position.id]);
  const [observation, setObservation] = useState<ReviewSnapshot | null>();
  const [bar, setBar] = useState(lastClosedBar);
  const active = useAutoTraderStore(s => s.running && s.config.managePositions);
  const halted = usePaperStore(s => s.aiHalted);
  const managed = !!position.management && active && !halted;

  useEffect(() => {
    const timer = window.setInterval(() => setBar(lastClosedBar()), 4000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (cached?.decision.bar === bar) return;
    let current = true;
    setObservation(undefined);
    void observePosition(position).then(data => { if (current) setObservation(data); });
    return () => { current = false; };
  }, [bar, position, cached]);

  const snapshot = cached?.decision.bar === bar ? cached : observation;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
        <Activity size={13} className="text-ai" /> {position.symbol} · {managed ? '自动管理' : '仅观察'}
        <span className="ml-auto">每 5 分钟研判</span>
      </div>
      {snapshot?.decision.bar === bar ? <ReviewCard position={position} snapshot={snapshot} /> : (
        <div className="rounded-lg border border-border bg-background/40 p-3 text-[11px] leading-relaxed text-muted-foreground">
          <p className="font-tabular mb-1.5 text-xs font-medium text-foreground">
            {position.side === 'LONG' ? '多' : '空'} · 开仓 {formatPrice(position.entryPrice, position.symbol)}
            {position.stopLoss && <> · 止损 {formatPrice(position.stopLoss, position.symbol)}</>}
          </p>
          {observation === undefined ? '正在读取已收盘的多周期行情…' : '缺少新鲜成交价、多周期行情或初始止损，本轮不作判断。'}
        </div>
      )}
      {position.management?.lastAction && <p className="font-tabular text-[11px] leading-relaxed text-ai">
        上次执行 {position.management.lastActionAt && clock.format(position.management.lastActionAt)} · {position.management.lastAction}
      </p>}
      {!position.management && <p className="text-[11px] text-muted-foreground">这笔仓位未授权自动管理，打开开关也不会接管。</p>}
    </div>
  );
}

function Tracking({ positions, onPreview }: { positions: Position[]; onPreview: () => void }) {
  const [id, setId] = useState('');
  const selected = positions.find(p => p.id === id) ?? positions[0];
  const cfg = useAutoTraderStore(s => s.config);
  const sources = [cfg.enableMacroHunter && `冲击度 ≥ ${cfg.minImpact} 的新闻`, cfg.enableTechScanner && '15m K 线巡航'].filter(Boolean);
  return (
    <div className="space-y-3">
      {positions.length > 1 && <div className="flex flex-wrap gap-1.5">
        {positions.map(p => <button type="button" key={p.id} aria-pressed={p === selected} onClick={() => setId(p.id)}
          className={cn('cursor-pointer rounded-lg px-2 py-1 text-[11px] focus-visible:outline-ring',
            p === selected ? 'bg-ai/15 text-ai' : 'bg-muted text-muted-foreground hover:text-foreground')}>
          {p.symbol} {p.side === 'LONG' ? '多' : '空'}
        </button>)}
      </div>}
      {selected ? <CurrentReview key={selected.id} position={selected} /> : (
        <div className="space-y-3 py-1">
          <div className="flex items-center justify-between gap-2">
            <strong className="text-[13px]">暂无可跟踪的 AI 持仓</strong>
            <button type="button" onClick={onPreview} className="flex cursor-pointer items-center gap-0.5 text-[11px] text-ai focus-visible:outline-ring">预演 <ArrowUpRight size={13} /></button>
          </div>
          <ol className="space-y-3">
            {([
              [Radar, '发现信号', sources.length ? sources.join('、') + (cfg.enableSmartMoney ? '。巨鲸共识辅助筛选。' : '。') : '新闻和 K 线巡航均已关闭，暂不寻找新信号。'],
              [Gauge, '评估风险', `置信度至少 ${cfg.minConfidence}%，结合趋势、盘口和可用风险额度定仓。`],
              [ScanLine, '跟踪走势', '4h 与 1h 看方向，15m 和 5m 确认变化。'],
              [ShieldCheck, '管理与复盘', '只收紧风险，不加仓。平仓后合并分批成交。'],
            ] as const).map(([Icon, title, body]) => <li key={title} className="flex items-center gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-ai/10 text-ai"><Icon size={16} /></span>
              <div><h4 className="text-xs font-medium">{title}</h4><p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{body}</p></div>
            </li>)}
          </ol>
        </div>
      )}
      <ExecutionSettings />
      <p className="text-[10px] leading-relaxed text-muted-foreground">手动仓位与独立策略不参与跟踪。原有止盈止损、1R 落袋和快讯救援按各自设置运行。</p>
    </div>
  );
}

export function PositionManagement({ positions }: { positions: Position[] }) {
  const [tab, setTab] = useState<Tab>(positions.length ? '持仓跟踪' : '场景预演');
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid shrink-0 grid-cols-3 border-b border-border px-2" role="group" aria-label="持仓管理视图">
        {tabs.map(name => (
          <button type="button" key={name} aria-pressed={tab === name} onClick={() => setTab(name)}
            className={cn('relative flex h-9 cursor-pointer items-center justify-center gap-1 text-xs font-medium focus-visible:outline-ring focus-visible:-outline-offset-2',
              name === tab ? 'text-ai' : 'text-muted-foreground hover:text-foreground')}>
            {name}
            {name === '持仓跟踪' && !!positions.length && <span className="font-tabular text-[10px]">{positions.length}</span>}
            {name === tab && <span className="absolute bottom-0 h-0.5 w-8 rounded-full bg-ai" />}
          </button>
        ))}
      </div>
      <div key={tab} className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-5">
        <div className="mx-auto max-w-lg">
          {tab === '场景预演' ? <Preview onTrack={() => setTab('持仓跟踪')} /> : tab === '交易复盘' ? <PositionRecap />
            : <Tracking positions={positions} onPreview={() => setTab('场景预演')} />}
        </div>
      </div>
    </div>
  );
}
