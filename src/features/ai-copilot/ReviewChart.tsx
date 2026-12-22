import { useId } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { cn, formatPrice } from '@/shared/lib/cn';
import type { Position } from '@/shared/paper-engine/paperStore';
import type { ReviewSnapshot } from './positionManager';

export function ReviewChart({ position, snapshot }: { position: Position; snapshot: ReviewSnapshot }) {
  const { symbol, entryPrice } = position;
  const { closes, price, decision } = snapshot;
  const series = [...closes, price];
  const lo = Math.min(entryPrice, ...series);
  const hi = Math.max(entryPrice, ...series);
  const y = (n: number) => 78 - (n - lo) / (hi - lo || 1) * 66;
  const pts = series.map((n, i) => `${(280 * i / (series.length - 1)).toFixed(1)},${y(n).toFixed(1)}`).join(' ');
  const fillId = useId();
  const reduced = useReducedMotion();
  const posY = y(price);
  const entryY = y(entryPrice);
  const labelY = Math.abs(posY - entryY) >= 20 ? entryY : posY > 45 ? posY - 20 : posY + 20;
  const tone = decision.r >= 0 ? 'text-buy' : 'text-sell';

  return (
    <div className="font-tabular relative flex w-full items-stretch gap-1 px-3" role="img"
      aria-label={`${symbol} 5 分钟收盘走势，开仓价 ${formatPrice(entryPrice, symbol)}，研判价 ${formatPrice(price, symbol)}`}>
      <div className="relative h-[90px] min-w-0 flex-1">
        <svg aria-hidden className="size-full overflow-visible" viewBox="0 0 280 90" preserveAspectRatio="none">
          <defs>
            <linearGradient id={fillId} x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" className={tone} stopOpacity=".25" />
              <stop offset="100%" stopColor="currentColor" className={tone} stopOpacity=".01" />
            </linearGradient>
          </defs>
          <path d="M0 12H280 M0 45H280 M0 78H280 M56 4V86 M112 4V86 M168 4V86 M224 4V86"
            className="stroke-muted-foreground/15" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
          <polygon points={`0,90 ${pts} 280,90`} fill={`url(#${fillId})`} />
          <path d={`M0 ${entryY}H260L280 ${labelY}`} strokeDasharray="4 3" fill="none" className="stroke-muted-foreground/65" />
          <motion.polyline key={decision.action} vectorEffect="non-scaling-stroke" className={tone}
            initial={reduced ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: .36 }}
            points={pts} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
        </svg>
        <span style={{ top: posY }} className={cn('absolute right-0 size-1.5 translate-x-1/2 -translate-y-1/2 rounded-full bg-current ring-4', tone,
          decision.r >= 0 ? 'ring-buy/15' : 'ring-sell/15')} />
      </div>
      <div className="relative ml-1 w-max text-right text-[10px] leading-4">
        <span className="invisible block h-0">开仓 {formatPrice(Math.max(price, entryPrice), symbol)}</span>
        <span style={{ top: labelY }} className="absolute right-0 -translate-y-1/2 whitespace-nowrap text-muted-foreground">开仓 {formatPrice(entryPrice, symbol)}</span>
        <span style={{ top: posY }} className={cn('absolute right-0 -translate-y-1/2 rounded px-1.5 text-[11px] font-semibold', tone,
          decision.r >= 0 ? 'bg-buy/12' : 'bg-sell/12')}>{formatPrice(price, symbol)}</span>
      </div>
    </div>
  );
}
