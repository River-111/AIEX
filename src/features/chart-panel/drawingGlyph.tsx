import type { CandleBar } from '@/shared/binance/types';
import { cn, formatPrice } from '@/shared/lib/cn';
import { quotePrice } from './quotePrice';
import { ensurePositionAnchors, type Anchor, type Drawing, type Hue } from './drawingModel';

export type XY = { x: number; y: number };
export const ink: Record<Hue, string> = {
  ai: 'text-ai',
  buy: 'text-buy',
  sell: 'text-sell',
  warning: 'text-warning',
  foreground: 'text-foreground',
};

const compactVol = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

function formatSpan(totalSeconds: number) {
  const mins = Math.max(1, Math.round(totalSeconds / 60));
  if (mins < 60) return `${mins}m`;
  const hours = mins / 60;
  if (hours < 24) return `${hours % 1 === 0 ? hours : hours.toFixed(1)}h`;
  const days = hours / 24;
  return `${days % 1 === 0 ? days : days.toFixed(1)}d`;
}

function labelWidth(text: string, available: number) {
  return Math.min(
    available,
    Math.ceil(text.length * 6.8 + (text.match(/[^\x00-\xff]/g)?.length ?? 0) * 5 + 12),
  );
}

function label(x: number, y: number, text: string, available: number, color?: string, rewardRisk?: string) {
  const width = labelWidth(text, available);
  return (
    <g data-rr={rewardRisk} transform={`translate(${Math.max(0, Math.min(x, available - width))},${y - 10})`}>
      <rect
        width={width}
        height="20"
        rx="4"
        fill="var(--card)"
        fillOpacity=".95"
        stroke={color ?? 'var(--border)'}
        strokeOpacity=".55"
        strokeWidth="0.8"
      />
      <text
        className="font-tabular"
        fill={color ?? 'currentColor'}
        x="6"
        y="14"
        fontSize="11"
        fontWeight="500"
      >
        {text}
      </text>
    </g>
  );
}

function line(a: XY, b: XY) {
  return `M${a.x} ${a.y} L${b.x} ${b.y}`;
}

export function DrawingGlyph({
  item,
  points,
  width,
  height,
  selected,
  symbol,
  seconds,
  interactive,
  bars,
  project,
  horizontalLabelY,
  horizontalLineClip,
}: {
  item: Drawing;
  points: XY[];
  width: number;
  height: number;
  selected: boolean;
  symbol: string;
  seconds: number;
  interactive: boolean;
  bars: readonly CandleBar[];
  project: (anchor: Anchor) => XY;
  horizontalLabelY?: number;
  horizontalLineClip?: string;
}) {
  const { shape, anchors, thick, hue, dashed } = item;
  const [a, b = a, c] = points;
  const [first, second = first, third] = anchors;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const start = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const stroke = { stroke: 'currentColor', strokeWidth: thick ? 2.5 : 1.5, strokeDasharray: dashed ? '5 4' : undefined };
  const area = { ...stroke, fill: 'currentColor', fillOpacity: 0.09 };
  let path = line(a, b);
  let content;
  let caption;

  switch (shape) {
    case 'horizontal': {
      path = `M0 ${a.y} H${width}`;
      if (horizontalLabelY !== undefined) {
        const text = (item.title ? item.title + '  ' : '') + formatPrice(first.price, symbol);
        const w = labelWidth(text, width);
        const x = Math.max(0, Math.min(10, width - w));
        const right = x + w;
        const end = Math.min(width, right + 24);
        caption = <>
          {Math.abs(a.y - horizontalLabelY) >= 1 && end > right && (
            <path
              d={`M${right} ${horizontalLabelY} C${right + 8} ${horizontalLabelY} ${end - 8} ${a.y} ${end} ${a.y}`}
              fill="none" stroke="currentColor" strokeWidth="1" clipPath={horizontalLineClip}
            />
          )}
          {label(x, horizontalLabelY, text, width)}
        </>;
      }
      break;
    }
    case 'vertical':
      path = `M${a.x} 0 V${height}`;
      break;
    case 'infinite':
    case 'ray': {
      const multiple = (Math.hypot(width, height) + Math.hypot(a.x, a.y)) / Math.max(1, Math.hypot(dx, dy));
      path = line(
        shape === 'ray' ? a : { x: a.x - dx * multiple, y: a.y - dy * multiple },
        { x: a.x + dx * multiple, y: a.y + dy * multiple },
      );
      break;
    }
    case 'channel':
      if (c) {
        const offset = { x: c.x + dx, y: c.y + dy };
        path += ' ' + line(c, offset);
        content = (
          <path
            d={line(a, b) + ` L${offset.x} ${offset.y} L${c.x} ${c.y} Z`}
            fill="currentColor"
            fillOpacity=".07"
          />
        );
      }
      break;
    case 'arrow': {
      const angle = Math.atan2(dy, dx);
      const tip = (t: number) => ({ x: b.x - 10 * Math.cos(angle + t), y: b.y - 10 * Math.sin(angle + t) });
      path += ' ' + line(b, tip(0.45)) + ' ' + line(b, tip(-0.45));
      break;
    }
    case 'measure':
    case 'box':
      path = `M${a.x} ${a.y} H${b.x} V${b.y} H${a.x} Z`;
      content = <rect x={start} y={top} width={Math.abs(dx)} height={Math.abs(dy)} fill="currentColor" fillOpacity=".1" />;
      if (shape === 'measure') {
        path += ' ' + line(a, b);
        const diff = second.price - first.price;
        const percent = first.price ? ((diff / first.price) * 100).toFixed(2) + '%' : '—';
        caption = label(
          center.x - 60,
          center.y,
          quotePrice(symbol, diff) + ' · ' + percent + ' · ' + Math.round(Math.abs(first.time - second.time) / seconds) + ' 根',
          width,
        );
      }
      break;
    case 'ellipse':
      path = '';
      content = <ellipse {...area} cx={center.x} cy={center.y} rx={Math.abs(dx / 2)} ry={Math.abs(dy / 2)} />;
      break;
    case 'brush':
      path = 'M' + points.map((p) => p.x + ' ' + p.y).join(' L');
      break;
    case 'fib': {
      const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
      const yAt = (n: number) => b.y - dy * n;
      const rightEdge = Math.max(a.x, b.x, Math.min(width - 8, start + Math.max(Math.abs(dx), width * 0.62)));
      const spanW = Math.max(24, rightEdge - start);
      path = levels.map((level) => `M${start} ${yAt(level)} H${start + spanW}`).join(' ');
      content = (
        <>
          {/* 0.236-0.786 浅衬底 + 0.382-0.618 黄金口袋高亮带 + 波段对角虚线 */}
          <rect
            x={start}
            y={Math.min(yAt(0.236), yAt(0.786))}
            width={spanW}
            height={Math.abs(yAt(0.786) - yAt(0.236))}
            fill="currentColor"
            fillOpacity=".05"
          />
          <rect
            x={start}
            y={Math.min(yAt(0.382), yAt(0.618))}
            width={spanW}
            height={Math.abs(yAt(0.618) - yAt(0.382))}
            fill="currentColor"
            fillOpacity=".15"
          />
          <path d={line(a, b)} stroke="currentColor" strokeWidth="1" strokeDasharray="3 3" strokeOpacity=".55" fill="none" />
        </>
      );
      let lastLabelY = -999;
      caption = levels.map((level) => {
        const y = yAt(level);
        if (Math.abs(y - lastLabelY) < 18 && level !== 0 && level !== 1 && level !== 0.618) return null;
        lastLabelY = y;
        const pctLabel = `${(level * 100).toFixed(level === 0 || level === 1 || level === 0.5 ? 0 : 1)}%`;
        const lvlPrice = quotePrice(symbol, second.price + (first.price - second.price) * level);
        return <g key={level}>{label(start + 4, y, `${pctLabel} (${level}) · ${lvlPrice}`, width)}</g>;
      });
      break;
    }
    case 'fibExt': {
      if (!c || !third) {
        path = line(a, b);
        break;
      }
      const swing = second.price - first.price;
      const extLevels = [0, 0.618, 1, 1.272, 1.618, 2.618];
      const rightX = Math.max(c.x + 180, width - 12);
      const levelPoints = extLevels.map((lvl) => {
        const price = third.price + swing * lvl;
        return { lvl, price, y: project({ time: third.time, price }).y };
      });
      path =
        line(a, b) +
        ' ' +
        line(b, c) +
        ' ' +
        levelPoints.map((lp) => `M${c.x} ${lp.y} H${rightX}`).join(' ');
      const y100 = levelPoints[2].y;
      const y1618 = levelPoints[4].y;
      content = (
        <rect
          x={c.x}
          y={Math.min(y100, y1618)}
          width={Math.max(0, rightX - c.x)}
          height={Math.abs(y1618 - y100)}
          fill="currentColor"
          fillOpacity=".11"
        />
      );
      caption = levelPoints.map((lp) => (
        <g key={lp.lvl}>
          {label(c.x + 4, lp.y, `${lp.lvl.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} · ${quotePrice(symbol, lp.price)}`, width)}
        </g>
      ));
      break;
    }
    case 'longPos':
    case 'shortPos': {
      const fullAnchors = ensurePositionAnchors(shape, anchors, seconds);
      if (fullAnchors.length < 3) break;
      const [entryA, tpA, slA] = fullAnchors;
      const entryPt = project(entryA);
      const tpPt = project(tpA);
      const slPt = project(slA);
      const xLeft = Math.min(entryPt.x, tpPt.x);
      const boxW = Math.max(68, Math.abs(tpPt.x - entryPt.x));
      const tpTop = Math.min(entryPt.y, tpPt.y);
      const tpH = Math.abs(entryPt.y - tpPt.y);
      const slTop = Math.min(entryPt.y, slPt.y);
      const slH = Math.abs(entryPt.y - slPt.y);
      const tpDist = Math.abs(tpA.price - entryA.price);
      const slDist = Math.abs(slA.price - entryA.price);
      const rr = slDist > 0 ? (tpDist / slDist).toFixed(2) : '—';
      const tpPct = entryA.price > 0 ? (tpDist / entryA.price) * 100 : 0;
      const slPct = entryA.price > 0 ? (slDist / entryA.price) * 100 : 0;
      const sideLabel = shape === 'longPos' ? '做多' : '做空';

      path = `M${xLeft} ${entryPt.y} H${xLeft + boxW}`;
      content = (
        <>
          <rect x={xLeft} y={tpTop} width={boxW} height={tpH} fill="var(--buy)" fillOpacity=".15" />
          <rect x={xLeft} y={slTop} width={boxW} height={slH} fill="var(--sell)" fillOpacity=".15" />
          <path d={`M${xLeft} ${tpPt.y} H${xLeft + boxW}`} stroke="var(--buy)" strokeWidth="1.3" strokeDasharray="4 3" />
          <path d={`M${xLeft} ${slPt.y} H${xLeft + boxW}`} stroke="var(--sell)" strokeWidth="1.3" strokeDasharray="4 3" />
          <path d={`M${xLeft} ${entryPt.y} H${xLeft + boxW}`} stroke="var(--foreground)" strokeWidth="1.6" />
        </>
      );
      caption = (
        <>
          {label(xLeft + 4, tpPt.y, `止盈 ${formatPrice(tpA.price, symbol)} (+${tpPct.toFixed(2)}%)`, width, 'var(--buy)')}
          {label(
            xLeft + Math.max(4, boxW / 2 - 58),
            entryPt.y,
            `${sideLabel} · R:R ${rr} · 入场 ${formatPrice(entryA.price, symbol)}`,
            width,
            'var(--foreground)',
            rr,
          )}
          {label(xLeft + 4, slPt.y, `止损 ${formatPrice(slA.price, symbol)} (-${slPct.toFixed(2)}%)`, width, 'var(--sell)')}
        </>
      );
      break;
    }
    case 'avwap': {
      let cumPV = 0;
      let cumV = 0;
      const curvePts: XY[] = [];
      let lastVwap = first.price;
      for (const bar of bars) {
        if (bar.time < first.time) continue;
        const typical = (bar.high + bar.low + bar.close) / 3;
        const vol = bar.volume > 0 ? bar.volume : 1;
        cumPV += typical * vol;
        cumV += vol;
        lastVwap = cumPV / cumV;
        curvePts.push(project({ time: bar.time, price: lastVwap }));
      }
      if (curvePts.length >= 2) {
        path = 'M' + curvePts.map((pt) => `${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' L');
        const endPt = curvePts[curvePts.length - 1];
        content = (
          <circle cx={curvePts[0].x} cy={curvePts[0].y} r={4.5} fill="currentColor" fillOpacity=".28" stroke="currentColor" strokeWidth="1.5" />
        );
        caption = label(endPt.x - 110, endPt.y - 12, `AVWAP  ${quotePrice(symbol, lastVwap)}`, width);
      } else {
        path = `M${a.x} ${a.y} H${width}`;
        caption = label(a.x + 8, a.y, `AVWAP  ${quotePrice(symbol, first.price)}`, width);
      }
      break;
    }
    case 'zone': {
      const zoneW = Math.max(40, width - start);
      const zoneH = Math.max(6, Math.abs(dy));
      const highPrice = Math.max(first.price, second.price);
      const lowPrice = Math.min(first.price, second.price);
      path = `M${start} ${top} H${width} M${start} ${top + zoneH} H${width} M${start} ${top} V${top + zoneH}`;
      content = <rect x={start} y={top} width={zoneW} height={zoneH} fill="currentColor" fillOpacity=".13" />;
      caption = label(
        start + 6,
        top + zoneH / 2,
        `${item.title ?? '供需区'}  ${quotePrice(symbol, lowPrice)} – ${quotePrice(symbol, highPrice)}`,
        width,
      );
      break;
    }
    case 'rangeStats': {
      const diff = second.price - first.price;
      const pct = first.price ? (diff / first.price) * 100 : 0;
      const isUp = diff >= 0;
      const tone = isUp ? 'var(--buy)' : 'var(--sell)';
      const tMin = Math.min(first.time, second.time);
      const tMax = Math.max(first.time, second.time);
      let totalVol = 0;
      let count = 0;
      for (const bar of bars) {
        if (bar.time >= tMin && bar.time <= tMax) {
          totalVol += bar.volume;
          count += 1;
        }
      }
      const barCount = count || Math.max(1, Math.round(Math.abs(tMax - tMin) / seconds));
      const spanText = formatSpan(Math.abs(tMax - tMin) || seconds);
      const line1 = `${isUp ? '+' : ''}${quotePrice(symbol, diff)} (${isUp ? '+' : ''}${pct.toFixed(2)}%)`;
      const line2 = `${barCount} 根 · ${spanText} · Vol ${compactVol.format(totalVol)}`;
      const cardW = Math.max(166, Math.ceil(Math.max(line1.length, line2.length) * 6.8 + 18));
      const cardX = Math.max(4, Math.min(center.x - cardW / 2, width - cardW - 4));
      const cardY = Math.max(4, Math.min(center.y - 22, height - 48));

      path = `M${a.x} ${a.y} H${b.x} V${b.y} H${a.x} Z ${line(a, b)}`;
      content = (
        <rect
          x={start}
          y={top}
          width={Math.abs(dx)}
          height={Math.abs(dy)}
          fill={tone}
          fillOpacity=".11"
          stroke={tone}
          strokeWidth="1.2"
          strokeDasharray="4 3"
        />
      );
      caption = (
        <g transform={`translate(${cardX},${cardY})`}>
          <rect
            width={cardW}
            height="42"
            rx="6"
            fill="var(--popover)"
            fillOpacity=".96"
            stroke={tone}
            strokeOpacity=".65"
            strokeWidth="1"
          />
          <text className="font-tabular" x={cardW / 2} y="17" textAnchor="middle" fill={tone} fontSize="11.5" fontWeight="600">
            {line1}
          </text>
          <text className="font-tabular" x={cardW / 2} y="33" textAnchor="middle" fill="var(--muted-foreground)" fontSize="10">
            {line2}
          </text>
        </g>
      );
      break;
    }
    case 'text':
      path = '';
      caption = label(a.x, a.y, item.title ?? '', width);
      break;
    default:
      if (item.title) caption = label(center.x - 30, center.y, item.title, width);
  }

  // 仅在「已选中且未锁定」时才启用 SVG 命中拦截；未选中时 100% 透传鼠标给底层 K 线图
  const editable = interactive && selected && !item.locked;
  const handles = shape === 'brush' ? [] : points;
  return (
    <g
      data-drawing={item.id}
      pointerEvents={editable ? undefined : 'none'}
      className={cn(ink[hue], editable && 'cursor-move touch-none')}
    >
      {content}
      {path && shape !== 'longPos' && shape !== 'shortPos' && shape !== 'rangeStats' && (
        <path {...stroke} fill="none" strokeLinecap="round" strokeLinejoin="round" d={path}
          clipPath={shape === 'horizontal' ? horizontalLineClip : undefined} />
      )}
      {editable &&
        (shape === 'ellipse' ? (
          <ellipse
            cx={center.x}
            cy={center.y}
            rx={Math.abs(dx / 2)}
            ry={Math.abs(dy / 2)}
            stroke="transparent"
            fill="none"
            strokeWidth={12}
            pointerEvents="stroke"
          />
        ) : shape === 'longPos' || shape === 'shortPos' || shape === 'zone' || shape === 'rangeStats' ? (
          <>
            <path d={path} strokeWidth={14} stroke="transparent" fill="none" pointerEvents="stroke" />
            <rect
              x={start}
              y={top}
              width={Math.max(40, shape === 'zone' ? width - start : Math.abs(dx))}
              height={Math.max(12, Math.abs(dy))}
              fill="transparent"
              pointerEvents="all"
            />
          </>
        ) : (
          <path d={path} strokeWidth={12} stroke="transparent" fill="none" pointerEvents="stroke" />
        ))}
      {caption && <g pointerEvents={editable ? 'visiblePainted' : 'none'}>{caption}</g>}
      {selected &&
        handles.map((p, i) => (
          <g key={i}>
            <circle cx={p.x} cy={p.y} r={4} fill="var(--card)" stroke="currentColor" strokeWidth={1.5} />
            {editable && (
              <circle
                data-handle={i}
                cx={p.x}
                cy={p.y}
                r={9}
                pointerEvents="all"
                fill="transparent"
                className="cursor-crosshair"
              />
            )}
          </g>
        ))}
    </g>
  );
}
