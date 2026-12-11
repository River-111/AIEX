import type { SymbolCode } from '@/shared/binance/types';
import type { OrderSide } from '@/shared/paper-engine/paperStore';

export interface TrendPoint {
  t: number;
  p: number;
}

export interface ReplayMilestone {
  progress: number;
  label: string;
  sub: string;
  tone: 'buy' | 'sell' | 'ai';
  price: number;
}

export interface ReplayDetails {
  symbol: SymbolCode;
  side: OrderSide;
  leverage: number;
  entryPrice: number;
  endPrice: number;
  totalSize: number;
  realizedPnl: number;
  durationText: string;
  triggerText: string;
  milestones: ReplayMilestone[];
}

export interface ReplayScene extends ReplayDetails {
  points: TrendPoint[];
  fromMarket: boolean;
}

export const CANVAS_W = 960;
export const CANVAS_H = 540;
export const REPLAY_DURATION_MS = 7500;
export const EXPORT_WIDTH = 1920;

export function createReplayRenderer(canvas: HTMLCanvasElement, scene: ReplayScene) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;

  const style = getComputedStyle(document.documentElement);
  const palette = {
    background: style.getPropertyValue('--background').trim(),
    card: style.getPropertyValue('--card').trim(),
    foreground: style.getPropertyValue('--foreground').trim(),
    muted: style.getPropertyValue('--muted-foreground').trim(),
    buy: style.getPropertyValue('--buy').trim(),
    sell: style.getPropertyValue('--sell').trim(),
    ai: style.getPropertyValue('--ai').trim(),
  };

  const { points, entryPrice, endPrice, symbol, side, totalSize, realizedPnl, milestones } = scene;
  const prices = [...points.map((point) => point.p), ...milestones.map((event) => event.price), entryPrice, endPrice];
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const padding = Math.max((max - min) * 0.18, entryPrice * 0.0008);
  const low = min - padding;
  const high = max + padding;

  const left = 86;
  const right = CANVAS_W - 36;
  const top = 126;
  const bottom = CANVAS_H - 73;
  const chartWidth = right - left;
  const chartHeight = bottom - top;
  const xOf = (progress: number) => left + progress * chartWidth;
  const yOf = (price: number) => bottom - ((price - low) / Math.max(1e-9, high - low)) * chartHeight;

  const precision = symbol === 'SOLUSDT' ? 3 : symbol === 'BTCUSDT' ? 1 : 2;
  const priceFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: precision, maximumFractionDigits: precision });
  const clockFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const sans = '-apple-system, BlinkMacSystemFont, sans-serif';
  const mono = 'ui-monospace, monospace';
  const title = `${symbol} · ${side === 'LONG' ? '做多' : '做空'} ${scene.leverage}x`;
  const source = scene.fromMarket ? 'Binance 走势' : '开平仓价格估算走势';
  const direction = side === 'LONG' ? 1 : -1;

  const grid = new Path2D();
  const axis = Array.from({ length: 5 }, (_, i) => {
    const y = top + (i / 4) * chartHeight;
    grid.moveTo(left, y);
    grid.lineTo(right, y);
    return { y, label: priceFormat.format(high - ((high - low) * i) / 4) };
  });
  const entryGuide = new Path2D();
  entryGuide.moveTo(left, yOf(entryPrice));
  entryGuide.lineTo(right, yOf(entryPrice));

  const trend = new Path2D();
  trend.moveTo(left, yOf(points[0].p));
  for (let i = 1; i < points.length; i++) {
    trend.lineTo(xOf(i / (points.length - 1)), yOf(points[i].p));
  }
  const area = new Path2D(trend);
  area.lineTo(right, bottom);
  area.lineTo(left, bottom);
  area.closePath();

  const annotations = milestones.map((event) => {
    const x = xOf(event.progress);
    const y = yOf(event.price);
    const boxX = Math.max(left, Math.min(x - 82, right - 164));
    const boxY = y - 54;
    const box = new Path2D();
    box.roundRect(boxX, boxY, 164, 42, 6);
    return { ...event, x, y, boxX, boxY, box };
  });

  return (elapsedMs: number) => {
    const progress = Math.max(0, Math.min(1, elapsedMs / REPLAY_DURATION_MS));
    const lineProgress = Math.min(1, progress / 0.84);
    const index = lineProgress * (points.length - 1);
    const previous = points[Math.floor(index)];
    const next = points[Math.ceil(index)];
    const fraction = index % 1;
    const price = previous.p + (next.p - previous.p) * fraction;
    const time = previous.t + (next.t - previous.t) * fraction;
    const pnl = progress >= 0.86 ? realizedPnl : (price - entryPrice) * totalSize * direction;
    const accent = pnl >= 0 ? palette.buy : palette.sell;
    const x = xOf(lineProgress);
    const y = yOf(price);

    ctx.setTransform(canvas.width / CANVAS_W, 0, 0, canvas.height / CANVAS_H, 0, 0);
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.textAlign = 'right';
    ctx.font = `12px ${mono}`;
    ctx.fillStyle = palette.muted;
    for (const tick of axis) ctx.fillText(tick.label, left - 10, tick.y + 4, left - 14);
    ctx.textAlign = 'left';

    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.muted;
    ctx.globalAlpha = 0.2;
    ctx.stroke(grid);
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = palette.ai;
    ctx.setLineDash([5, 5]);
    ctx.stroke(entryGuide);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(left - 2, top, x - left + 2, chartHeight + 2);
    ctx.clip();
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.10;
    ctx.fill(area);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.stroke(trend);
    ctx.restore();

    for (const event of annotations) {
      if (lineProgress < event.progress) continue;
      const color = palette[event.tone];
      ctx.beginPath();
      ctx.arc(event.x, event.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.fillStyle = palette.card;
      ctx.fill(event.box);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.stroke(event.box);
      ctx.fillStyle = color;
      ctx.font = `600 13px ${sans}`;
      ctx.fillText(event.label, event.boxX + 10, event.boxY + 16, 144);
      ctx.fillStyle = palette.foreground;
      ctx.font = `12px ${mono}`;
      ctx.fillText(event.sub, event.boxX + 10, event.boxY + 33, 144);
    }

    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fillStyle = palette.foreground;
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = palette.foreground;
    ctx.font = `700 24px ${sans}`;
    ctx.fillText(title, left, 45);
    ctx.fillStyle = palette.muted;
    ctx.font = `14px ${sans}`;
    ctx.fillText(scene.triggerText, left, 74, 475);

    ctx.textAlign = 'right';
    ctx.fillStyle = accent;
    ctx.font = `700 32px ${mono}`;
    ctx.fillText(`${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} USDT`, right, 46, 340);
    ctx.fillStyle = palette.foreground;
    ctx.font = `13px ${mono}`;
    ctx.fillText(`当前 ${priceFormat.format(price)} USDT · 历时 ${scene.durationText}`, right, 74, 320);
    ctx.textAlign = 'left';

    ctx.fillStyle = palette.muted;
    ctx.globalAlpha = 0.25;
    ctx.fillRect(left, CANVAS_H - 44, chartWidth, 3);
    ctx.globalAlpha = 1;
    ctx.fillStyle = accent;
    ctx.fillRect(left, CANVAS_H - 44, chartWidth * lineProgress, 3);
    ctx.fillStyle = palette.muted;
    ctx.font = `12px ${mono}`;
    ctx.fillText(`${clockFormat.format(time)} · ${source}`, left, CANVAS_H - 20);
  };
}

export function playReplay(draw: (elapsed: number) => void, onFinished?: () => void) {
  let frameId = 0;
  let startAt: number | undefined;

  const render = (now: number) => {
    startAt ??= now;
    const elapsed = Math.min(REPLAY_DURATION_MS, now - startAt);
    draw(elapsed);
    if (elapsed < REPLAY_DURATION_MS) frameId = requestAnimationFrame(render);
    else onFinished?.();
  };

  draw(0);
  frameId = requestAnimationFrame(render);
  return () => cancelAnimationFrame(frameId);
}

export function recordReplayVideo(scene: ReplayScene, signal: AbortSignal): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = EXPORT_WIDTH;
    canvas.height = (EXPORT_WIDTH * CANVAS_H) / CANVAS_W;
    const draw = createReplayRenderer(canvas, scene);
    if (!draw || typeof MediaRecorder === 'undefined' || !canvas.captureStream || !MediaRecorder.isTypeSupported('video/webm')) {
      reject(new Error('当前浏览器不支持导出 WebM 视频'));
      return;
    }

    draw(0);
    const stream = canvas.captureStream(60);
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8') ? 'video/webm;codecs=vp8' : 'video/webm';
    const chunks: BlobPart[] = [];
    let recorder: MediaRecorder;
    let stopPlayback: (() => void) | undefined;

    function release() {
      stopPlayback?.();
      for (const track of stream.getTracks()) track.stop();
      signal.removeEventListener('abort', cancel);
    }

    function cancel() {
      if (recorder?.state === 'recording') recorder.stop();
      release();
      reject(signal.reason);
    }

    try {
      signal.throwIfAborted();
      recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 });
      recorder.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data);
      };
      recorder.onstop = () => {
        release();
        if (signal.aborted) return;
        if (chunks.length === 0) reject(new Error('未录制到视频画面，请重试'));
        else resolve(new Blob(chunks, { type: mimeType }));
      };
      recorder.onerror = () => {
        release();
        reject(new Error('视频录制失败，请重试'));
      };
      signal.addEventListener('abort', cancel, { once: true });
      recorder.start();
      stopPlayback = playReplay(draw, () => {
        if (recorder.state === 'recording') recorder.stop();
      });
    } catch (error) {
      release();
      reject(error);
    }
  });
}
