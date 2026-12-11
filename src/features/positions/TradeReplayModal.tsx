import { useEffect, useRef, useState } from 'react';
import { Code2, Film, Loader2, RotateCcw, Video, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { SymbolCode } from '@/shared/binance/types';
import { cn, formatPrice, formatSignedUsd } from '@/shared/lib/cn';
import { springSnappy } from '@/shared/motion/presets';
import type { OrderSide, OrderSource, TradeRecord } from '@/shared/paper-engine/paperStore';
import {
  CANVAS_H,
  CANVAS_W,
  createReplayRenderer,
  EXPORT_WIDTH,
  playReplay,
  recordReplayVideo,
  REPLAY_DURATION_MS,
  type ReplayDetails,
  type ReplayScene,
  type TrendPoint,
} from './tradeReplayRenderer';

export interface ReplayFlowInput {
  id: string;
  symbol: SymbolCode;
  side: OrderSide;
  source: OrderSource;
  leverage?: number;
  triggerText?: string;
  strategyTag?: string;
  openRecords: TradeRecord[];
  partialCloseRecords: TradeRecord[];
  closeRecord?: TradeRecord;
  livePrice?: number;
}

async function fetchBinanceJson<T>(pathAndQuery: string): Promise<T> {
  const requestSignal = () => typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
    ? AbortSignal.timeout(4000)
    : undefined;
  try {
    const direct = await fetch(`https://fapi.binance.com${pathAndQuery}`, { signal: requestSignal() });
    if (direct.ok) return (await direct.json()) as T;
  } catch {
    // fallback to vite proxy
  }
  const proxied = await fetch(`/binance-fapi${pathAndQuery}`, { signal: requestSignal() });
  if (!proxied.ok) throw new Error(`HTTP ${proxied.status}`);
  return (await proxied.json()) as T;
}

/**
 * 拉取开仓起点到平仓终点之间的币安真实走势线（带分阶段进度回调）
 */
async function fetchIntervalTrendline(
  symbol: SymbolCode,
  startMs: number,
  endMs: number,
  startPrice: number,
  endPrice: number,
  onProgress?: (pct: number, stage: string) => void
): Promise<Pick<ReplayScene, 'points' | 'fromMarket'>> {
  onProgress?.(18, '正在连接币安行情节点...');
  const replayEnd = Math.max(endMs, startMs + 1);
  const spanMs = replayEnd - startMs;
  const padMs = Math.min(180_000, Math.max(15_000, Math.floor(spanMs * 0.12)));
  const qStart = startMs - padMs;
  const qEnd = Math.min(Date.now(), replayEnd + padMs);

  const rawPoints: TrendPoint[] = [];

  try {
    if (spanMs <= 20 * 60_000) {
      onProgress?.(45, '正在拉取区间秒级逐笔成交 (aggTrades)...');
      const trades = await fetchBinanceJson<Array<{ T: number; p: string }>>(
        `/fapi/v1/aggTrades?symbol=${symbol}&startTime=${qStart}&endTime=${qEnd}&limit=1000`
      );
      onProgress?.(78, `已获取 ${trades.length} 笔成交，正在聚合秒级趋势...`);
      const bucketSec = Math.max(1, Math.ceil((qEnd - qStart) / 1000 / 160));
      const buckets = new Map<number, number>();
      for (const tr of trades) {
        const key = Math.floor(tr.T / (bucketSec * 1000)) * bucketSec * 1000;
        buckets.set(key, parseFloat(tr.p));
      }
      Array.from(buckets.entries())
        .sort((a, b) => a[0] - b[0])
        .forEach(([t, p]) => rawPoints.push({ t, p }));
    } else {
      onProgress?.(45, '正在拉取区间 1m 历史走势数据...');
      const interval = spanMs > 12 * 3600_000 ? '5m' : '1m';
      const klines = await fetchBinanceJson<Array<[number, string, string, string, string]>>(
        `/fapi/v1/klines?symbol=${symbol}&interval=${interval}&startTime=${qStart}&endTime=${qEnd}&limit=500`
      );
      onProgress?.(78, `已获取 ${klines.length} 个周期点，正在平滑插值...`);
      for (const k of klines) {
        rawPoints.push({ t: k[0], p: parseFloat(k[4]) });
      }
    }
  } catch {
    onProgress?.(78, '直连超时，正在基于开平仓锚点生成平滑走势...');
  }

  const intervalPoints = rawPoints
    .filter(({ t, p }) => t > startMs && t < replayEnd && Number.isFinite(p) && p > 0)
    .sort((a, b) => a.t - b.t);

  if (intervalPoints.length < 12) {
    const count = 72;
    const list: TrendPoint[] = [];
    for (let i = 0; i < count; i++) {
      const r = i / (count - 1);
      const t = startMs + r * spanMs;
      const linear = startPrice + (endPrice - startPrice) * r;
      const wave =
        Math.sin(r * Math.PI * 3.2) *
        Math.max(Math.abs(endPrice - startPrice) * 0.18, startPrice * 0.0005) *
        Math.sin(r * Math.PI);
      list.push({ t, p: i === 0 ? startPrice : i === count - 1 ? endPrice : linear + wave });
    }
    onProgress?.(100, '走势合成完成');
    return { points: list, fromMarket: false };
  }

  onProgress?.(92, '正在整理价格走势...');
  const targetCount = 160;
  const anchors = [{ t: startMs, p: startPrice }, ...intervalPoints, { t: replayEnd, p: endPrice }];
  const resampled: TrendPoint[] = [];
  let cursor = 0;

  for (let i = 0; i < targetCount; i++) {
    const r = i / (targetCount - 1);
    const t = startMs + r * spanMs;
    while (cursor < anchors.length - 2 && anchors[cursor + 1].t < t) {
      cursor++;
    }
    const a = anchors[cursor];
    const b = anchors[cursor + 1];
    const seg = Math.max(1, b.t - a.t);
    const localR = Math.min(1, Math.max(0, (t - a.t) / seg));
    resampled.push({ t, p: a.p + (b.p - a.p) * localR });
  }
  onProgress?.(100, '准备就绪');
  return { points: resampled, fromMarket: true };
}

function formatDurationText(ms: number): string {
  const sec = Math.max(1, Math.floor(ms / 1000));
  if (sec < 60) return `${sec} 秒`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分 ${sec % 60} 秒`;
  return `${Math.floor(min / 60)} 小时 ${min % 60} 分`;
}

/** 生成可独立双击播放的单文件动态 HTML */
function buildStandaloneReplayHtml(payload: ReplayScene): string {
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${payload.symbol} 交易电影回放 · AI Futures</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:#07090d;color:#eaecef;font-family:-apple-system,BlinkMacSystemFont,"Inter","PingFang SC",sans-serif;padding:20px}
  .frame{width:min(960px,100%);border-radius:16px;overflow:hidden;border:1px solid #232833;box-shadow:0 24px 80px rgba(0,0,0,.65);background:#0b0e14}
  canvas{display:block;width:100%;height:auto}
  .bar{display:flex;gap:10px}
  button{background:#1c2029;color:#eaecef;border:1px solid #2d3340;border-radius:8px;padding:8px 16px;font-size:13px;cursor:pointer}
  button:hover{background:#272d3a}
</style>
</head>
<body>
  <div class="frame"><canvas id="c" width="960" height="540"></canvas></div>
  <div class="bar"><button id="replay">↻ 重新播放</button></div>
<script>
const D = ${safeJson};
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d', {alpha:false});
const W = ${CANVAS_W}, H = ${CANVAS_H}, DUR = ${REPLAY_DURATION_MS};
const pts = D.points;
const prices = [...pts.map(p => p.p), D.entryPrice, D.endPrice];
const minP = Math.min(...prices), maxP = Math.max(...prices);
const padP = Math.max((maxP - minP) * 0.22, D.entryPrice * 0.0008);
const lo = minP - padP, hi = maxP + padP;
const padL = 62, padR = 54, padT = 132, padB = 82;
const cw = W - padL - padR, ch = H - padT - padB;
const xOf = r => padL + r * cw;
const yOf = p => padT + (1 - (p - lo) / Math.max(1e-9, hi - lo)) * ch;
const trend = new Path2D();
trend.moveTo(padL,yOf(pts[0].p));
for(let i=1;i<pts.length;i++) trend.lineTo(xOf(i/(pts.length-1)),yOf(pts[i].p));
const area = new Path2D(trend);
area.lineTo(W-padR,padT+ch); area.lineTo(padL,padT+ch); area.closePath();
const priceFormat = new Intl.NumberFormat('en-US',{maximumFractionDigits:D.symbol==='SOLUSDT'?3:D.symbol==='BTCUSDT'?1:2});

let startAt = performance.now();
let lastFrame = startAt;
let frameId = 0;
function draw(now) {
  ctx.setTransform(canvas.width/W,0,0,canvas.height/H,0,0);
  const prog = Math.min(1, (now - startAt) / DUR);
  const eased = Math.min(1,prog/0.84);
  const sample = eased * (pts.length - 1);
  const a = pts[Math.floor(sample)].p, b = pts[Math.ceil(sample)].p;
  const curP = a + (b-a) * (sample%1);
  const dir = D.side === 'LONG' ? 1 : -1;
  const livePnl = prog >= 0.86 ? D.realizedPnl : (curP - D.entryPrice) * D.totalSize * dir;
  const isPos = livePnl >= 0;
  const accent = isPos ? '#0ecb81' : '#f6465d';

  ctx.fillStyle = '#0b0d10'; ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = 1;
  for(let i=0;i<=4;i++){const y=padT+(ch/4)*i;ctx.beginPath();ctx.moveTo(padL,y);ctx.lineTo(W-padR,y);ctx.stroke();}

  const entryY = yOf(D.entryPrice);
  ctx.save(); ctx.setLineDash([5,5]); ctx.strokeStyle='rgba(148,163,184,0.35)';
  ctx.beginPath(); ctx.moveTo(padL, entryY); ctx.lineTo(W-padR, entryY); ctx.stroke(); ctx.restore();

  const hx = xOf(eased), hy = yOf(curP);
  ctx.save(); ctx.beginPath(); ctx.rect(padL-2,padT,hx-padL+2,ch+2); ctx.clip();
  ctx.fillStyle = accent; ctx.globalAlpha = 0.10; ctx.fill(area);
  ctx.globalAlpha = 1; ctx.strokeStyle = accent; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.stroke(trend);
  ctx.restore();
  ctx.beginPath(); ctx.arc(hx, hy, 5.5, 0, Math.PI*2); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.strokeStyle = accent; ctx.lineWidth = 2; ctx.stroke();

  for(const m of D.milestones){
    if(eased < m.progress) continue;
    const mx = xOf(m.progress), my = yOf(m.price);
    const mc = m.tone==='buy'?'#0ecb81':m.tone==='sell'?'#f6465d':'#8b8cf8';
    ctx.beginPath(); ctx.arc(mx, my, 4.5, 0, Math.PI*2); ctx.fillStyle = mc; ctx.fill();
    ctx.fillStyle = 'rgba(19,21,25,0.9)'; ctx.strokeStyle = mc; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(Math.min(W-210, Math.max(padL, mx-65)), my-48, 150, 34, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = mc; ctx.font = '600 11px sans-serif';
    ctx.fillText(m.label, Math.min(W-202, Math.max(padL+8, mx-57)), my-34);
    ctx.fillStyle = '#cbd5e1'; ctx.font = '10px monospace';
    ctx.fillText(m.sub, Math.min(W-202, Math.max(padL+8, mx-57)), my-20);
  }

  ctx.fillStyle = '#eaecef'; ctx.font = '700 22px sans-serif';
  ctx.fillText(D.symbol + ' · ' + (D.side==='LONG'?'做多':'做空') + ' ' + D.leverage + 'x', padL, 48);
  ctx.fillStyle = '#848e9c'; ctx.font = '12px sans-serif';
  ctx.fillText(D.triggerText, padL, 74, 475);

  ctx.textAlign = 'right';
  ctx.fillStyle = accent; ctx.font = '700 32px monospace';
  ctx.fillText((livePnl>=0?'+':'') + livePnl.toFixed(2) + ' USDT', W-padR, 52);
  ctx.fillStyle = '#cbd5e1'; ctx.font = '13px monospace';
  ctx.fillText('当前 ' + priceFormat.format(curP) + ' USDT · 持仓 ' + D.durationText, W-padR, 76, 320);
  ctx.textAlign = 'left';
  ctx.fillText(D.fromMarket ? 'Binance 走势' : '开平仓价格估算走势',padL,H-20);
}
function tick(now) {
  lastFrame = now;
  draw(now);
  if(now-startAt < DUR) frameId = requestAnimationFrame(tick);
}
function resize() {
  const width = Math.min(${EXPORT_WIDTH},Math.round(canvas.clientWidth*(devicePixelRatio||1)));
  if(width > 0 && width !== canvas.width) {
    canvas.width = width;
    canvas.height = Math.round(width*H/W);
    draw(lastFrame);
  }
}
function replay() {
  cancelAnimationFrame(frameId);
  startAt = lastFrame = performance.now();
  draw(lastFrame);
  frameId = requestAnimationFrame(tick);
}
new ResizeObserver(resize).observe(canvas);
window.addEventListener('resize',resize);
document.getElementById('replay').onclick = replay;
resize();
replay();
</script>
</body>
</html>`;
}

function snapshotReplay(flow: ReplayFlowInput, now: number) {
  const startMs = flow.openRecords[0]?.timestamp ?? (flow.closeRecord?.timestamp ?? now) - 60_000;
  const endMs = flow.closeRecord?.timestamp ?? now;
  const entryPrice = flow.openRecords[0]?.price ?? flow.closeRecord?.price ?? flow.livePrice ?? 1;
  const endPrice = flow.closeRecord?.price ?? flow.livePrice ?? entryPrice;
  const totalSize = flow.openRecords.reduce((sum, record) => sum + record.size, 0) || flow.closeRecord?.size || 0.1;
  const realizedPnl = flow.closeRecord?.realizedPnl !== undefined
    ? flow.partialCloseRecords.reduce((sum, record) => sum + (record.realizedPnl ?? 0), flow.closeRecord.realizedPnl)
    : (endPrice - entryPrice) * totalSize * (flow.side === 'LONG' ? 1 : -1);
  const leverage = flow.leverage ?? 10;
  const span = Math.max(1, endMs - startMs);
  const details: ReplayDetails = {
    symbol: flow.symbol,
    side: flow.side,
    leverage,
    entryPrice,
    endPrice,
    totalSize,
    realizedPnl,
    durationText: formatDurationText(span),
    triggerText: flow.triggerText ?? (flow.source === 'AI_AGENT' ? 'AI 策略信号触发' : '手动合约交易'),
    milestones: [
      {
        progress: 0,
        label: `${flow.side === 'LONG' ? '开多' : '开空'} ${leverage}x`,
        sub: `${formatPrice(entryPrice, flow.symbol)} USDT`,
        tone: 'ai',
        price: entryPrice,
      },
      ...flow.partialCloseRecords.map((record) => ({
        progress: Math.min(1, Math.max(0, (record.timestamp - startMs) / span)),
        label: '落袋 50% · 保本',
        sub: record.realizedPnl !== undefined ? `${formatSignedUsd(record.realizedPnl)} U` : '已保本',
        tone: 'buy' as const,
        price: record.price,
      })),
      {
        progress: 1,
        label: flow.closeRecord ? '平仓结算' : '持仓快照',
        sub: `${formatPrice(endPrice, flow.symbol)} USDT`,
        tone: realizedPnl >= 0 ? 'buy' : 'sell',
        price: endPrice,
      },
    ],
  };
  return { startMs, endMs, details };
}

function downloadReplay(blob: Blob, symbol: SymbolCode, extension: 'html' | 'webm') {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${symbol}-trade-replay-${Date.now()}.${extension}`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function TradeReplayModal({
  open,
  onClose,
  flow,
}: {
  open: boolean;
  onClose: () => void;
  flow: ReplayFlowInput;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<{ restart: () => void; stop: () => void } | null>(null);
  const exportRef = useRef<AbortController | null>(null);
  const flowSnapshotRef = useRef(flow);
  flowSnapshotRef.current = flow;

  const [loadPct, setLoadPct] = useState(0);
  const [loadStage, setLoadStage] = useState('');
  const [durationText, setDurationText] = useState('');
  const [replay, setReplay] = useState<{ flowId: string; scene: ReplayScene } | null>(null);
  const [recording, setRecording] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const scene = replay?.flowId === flow.id ? replay.scene : null;

  // 播放及导出共用打开弹窗时的交易快照，外部行情和父组件更新不会重置播放进度。
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const { startMs, endMs, details } = snapshotReplay(flowSnapshotRef.current, Date.now());
    setDurationText(details.durationText);
    setReplay(null);
    setLoadPct(10);
    setLoadStage('初始化回放快照...');
    setExportError(null);

    void fetchIntervalTrendline(details.symbol, startMs, endMs, details.entryPrice, details.endPrice, (pct, stage) => {
      if (!cancelled) {
        setLoadPct(pct);
        setLoadStage(stage);
      }
    }).then((trend) => {
      if (!cancelled) setReplay({ flowId: flow.id, scene: { ...details, ...trend } });
    });
    return () => {
      cancelled = true;
      exportRef.current?.abort();
    };
  }, [open, flow.id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!open || !scene || !canvas) return;
    const draw = createReplayRenderer(canvas, scene);
    if (!draw) return;

    let elapsed = 0;
    let stopPlayback: (() => void) | undefined;
    const resize = () => {
      const width = Math.min(EXPORT_WIDTH, Math.round(canvas.clientWidth * (window.devicePixelRatio || 1)));
      const height = Math.round((width * CANVAS_H) / CANVAS_W);
      if (width > 0 && (canvas.width !== width || canvas.height !== height)) {
        canvas.width = width;
        canvas.height = height;
        draw(elapsed);
      }
    };

    const restart = () => {
      stopPlayback?.();
      stopPlayback = playReplay((frameTime) => {
        elapsed = frameTime;
        draw(elapsed);
      });
    };

    previewRef.current = { restart, stop: () => stopPlayback?.() };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    window.addEventListener('resize', resize);
    resize();
    restart();

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
      stopPlayback?.();
      previewRef.current = null;
    };
  }, [open, scene]);

  const handleExportVideo = async () => {
    if (!scene || exportRef.current) return;
    const controller = new AbortController();
    exportRef.current = controller;
    setExportError(null);
    setRecording(true);
    previewRef.current?.stop();

    try {
      const blob = await recordReplayVideo(scene, controller.signal);
      if (!controller.signal.aborted) downloadReplay(blob, scene.symbol, 'webm');
    } catch (error) {
      if (!controller.signal.aborted) {
        setExportError(error instanceof Error ? error.message : '视频导出失败，请重试');
      }
    } finally {
      if (exportRef.current === controller) {
        exportRef.current = null;
        setRecording(false);
      }
    }
  };

  const handleExportHtml = () => {
    if (!scene) return;
    const blob = new Blob([buildStandaloneReplayHtml(scene)], { type: 'text/html;charset=utf-8' });
    downloadReplay(blob, scene.symbol, 'html');
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          {/* 无背景遮罩 UI，仅保留透明点击关闭层 */}
          <div onClick={onClose} className="fixed inset-0" />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="交易电影回放与分享"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={springSnappy}
            className="relative z-10 flex w-full max-w-[920px] flex-col overflow-hidden rounded-2xl border border-border bg-popover shadow-2xl"
          >
            {/* 顶栏 */}
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <Film className="h-4 w-4 text-ai" />
                <span className="text-sm font-semibold text-foreground">
                  交易电影回放 · {flow.symbol}
                </span>
                <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground font-tabular">
                  {durationText}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭交易回放"
                className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* 16:9 电影回放画布 */}
            <div className="relative bg-background">
              <canvas
                ref={canvasRef}
                width={CANVAS_W}
                height={CANVAS_H}
                className="block aspect-video w-full"
              />
              {!scene && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background px-8">
                  <div className="flex w-full max-w-[300px] items-center justify-between text-xs font-tabular">
                    <span className="text-foreground/90">{loadStage || '正在拉取走势...'}</span>
                    <span className="font-semibold text-ai">{loadPct}%</span>
                  </div>
                  <div className="h-1.5 w-full max-w-[300px] overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full rounded-full bg-ai transition-all duration-300"
                      style={{ width: `${loadPct}%` }}
                    />
                  </div>
                </div>
              )}
              {recording && (
                <div className="absolute top-3 left-3 flex items-center gap-1.5 rounded-full bg-sell/90 px-2.5 py-1 text-[11px] font-semibold text-sell-foreground">
                  <span className="h-2 w-2 rounded-full bg-sell-foreground animate-pulse" />
                  <span>正在生成 1080p 视频…</span>
                </div>
              )}
            </div>

            {exportError && <p role="alert" className="border-t border-border px-4 py-2 text-xs text-sell">{exportError}</p>}

            {/* 底部操作条：重播 / 导出高清视频 / 导出独立 HTML */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-4 py-3">
              <button
                type="button"
                disabled={!scene || recording}
                onClick={() => previewRef.current?.restart()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent transition-colors cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>重新播放</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!scene || recording}
                  onClick={handleExportHtml}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Code2 className="h-3.5 w-3.5 text-ai" />
                  <span>导出动态 HTML</span>
                </button>

                <button
                  type="button"
                  disabled={!scene || recording}
                  onClick={() => void handleExportVideo()}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-opacity cursor-pointer disabled:opacity-50',
                    'bg-ai text-ai-foreground hover:opacity-90'
                  )}
                >
                  {recording ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Video className="h-3.5 w-3.5" />
                  )}
                  <span>{recording ? '录制导出中...' : '导出高清视频 (.webm)'}</span>
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
