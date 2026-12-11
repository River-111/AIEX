import { useEffect, useRef } from 'react';
import type { EquityPoint } from './backtestEngine';

interface EquityCurveChartProps {
  points: EquityPoint[];
  initialCapital: number;
}

/**
 * 高清 Canvas 权益曲线 + 基准收益对比 + 底部水下回撤图（Underwater Drawdown）
 */
export function EquityCurveChart({ points, initialCapital }: EquityCurveChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const draw = () => {
      const w = parent.clientWidth || 640;
      const h = parent.clientHeight || 260;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      if (points.length < 2) {
        ctx.fillStyle = 'rgba(148,163,184,0.6)';
        ctx.font = '12px ui-sans-serif, system-ui';
        ctx.textAlign = 'center';
        ctx.fillText('点击左侧「运行真实历史回测」加载币安历史数据并生成权益曲线', w / 2, h / 2);
        return;
      }

      const padL = 62;
      const padR = 16;
      const padT = 18;
      const padB = 22;
      const eqH = Math.round((h - padT - padB) * 0.72);
      const ddTop = padT + eqH + 10;
      const ddH = Math.max(36, h - ddTop - padB);
      const chartW = w - padL - padR;

      // 降采样到最多 420 点，保证大图极其流畅
      const step = Math.max(1, Math.floor(points.length / 420));
      const sampled: EquityPoint[] = [];
      for (let i = 0; i < points.length; i += step) sampled.push(points[i]);
      if (sampled[sampled.length - 1] !== points[points.length - 1]) {
        sampled.push(points[points.length - 1]);
      }

      let minEq = initialCapital;
      let maxEq = initialCapital;
      let maxDd = 2;
      for (const p of sampled) {
        if (p.equity < minEq) minEq = p.equity;
        if (p.equity > maxEq) maxEq = p.equity;
        if (p.benchmarkEquity < minEq) minEq = p.benchmarkEquity;
        if (p.benchmarkEquity > maxEq) maxEq = p.benchmarkEquity;
        if (p.drawdownPct > maxDd) maxDd = p.drawdownPct;
      }
      const span = Math.max(maxEq - minEq, initialCapital * 0.02);
      minEq -= span * 0.08;
      maxEq += span * 0.08;

      const xOf = (idx: number) => padL + (idx / Math.max(1, sampled.length - 1)) * chartW;
      const yEq = (val: number) => padT + ((maxEq - val) / (maxEq - minEq)) * eqH;
      const yDd = (dd: number) => ddTop + (dd / (maxDd * 1.15)) * ddH;

      // 1. 权益区网格线
      ctx.strokeStyle = 'rgba(148,163,184,0.12)';
      ctx.lineWidth = 1;
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillStyle = 'rgba(148,163,184,0.75)';
      ctx.textAlign = 'right';

      for (let i = 0; i <= 3; i++) {
        const y = padT + (eqH / 3) * i;
        const val = maxEq - ((maxEq - minEq) / 3) * i;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
        ctx.stroke();
        ctx.fillText(`$${(val / 1000).toFixed(1)}k`, padL - 6, y + 3);
      }

      // 初始资金基准虚线
      const baseLineY = yEq(initialCapital);
      ctx.strokeStyle = 'rgba(148,163,184,0.28)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(padL, baseLineY);
      ctx.lineTo(w - padR, baseLineY);
      ctx.stroke();
      ctx.setLineDash([]);

      // 2. 现货买入持有基准曲线（灰色虚线）
      ctx.beginPath();
      sampled.forEach((p, idx) => {
        const x = xOf(idx);
        const y = yEq(p.benchmarkEquity);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = 'rgba(148,163,184,0.45)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      // 3. 策略权益主曲线（盈利用绿，亏损用红）
      const finalEq = sampled[sampled.length - 1].equity;
      const isProfit = finalEq >= initialCapital;
      const strokeCol = isProfit ? '#22c55e' : '#f43f5e';

      ctx.beginPath();
      sampled.forEach((p, idx) => {
        const x = xOf(idx);
        const y = yEq(p.equity);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 2;
      ctx.stroke();

      // 渐变填充
      ctx.lineTo(xOf(sampled.length - 1), padT + eqH);
      ctx.lineTo(xOf(0), padT + eqH);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, padT, 0, padT + eqH);
      grad.addColorStop(0, isProfit ? 'rgba(34,197,94,0.22)' : 'rgba(244,63,94,0.22)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fill();

      // 4. 水下回撤区（Underwater Drawdown）
      ctx.strokeStyle = 'rgba(148,163,184,0.18)';
      ctx.beginPath();
      ctx.moveTo(padL, ddTop);
      ctx.lineTo(w - padR, ddTop);
      ctx.stroke();

      ctx.fillStyle = 'rgba(244,63,94,0.75)';
      ctx.textAlign = 'right';
      ctx.fillText(`-${maxDd.toFixed(1)}%`, padL - 6, ddTop + ddH - 2);
      ctx.fillStyle = 'rgba(148,163,184,0.65)';
      ctx.fillText('回撤 0%', padL - 6, ddTop + 8);

      ctx.beginPath();
      ctx.moveTo(xOf(0), ddTop);
      sampled.forEach((p, idx) => {
        ctx.lineTo(xOf(idx), yDd(p.drawdownPct));
      });
      ctx.lineTo(xOf(sampled.length - 1), ddTop);
      ctx.closePath();
      ctx.fillStyle = 'rgba(244,63,94,0.22)';
      ctx.fill();

      ctx.beginPath();
      sampled.forEach((p, idx) => {
        const x = xOf(idx);
        const y = yDd(p.drawdownPct);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = 'rgba(244,63,94,0.75)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // 5. 底部时间刻度
      ctx.fillStyle = 'rgba(148,163,184,0.65)';
      ctx.textAlign = 'center';
      const ticks = 4;
      for (let i = 0; i <= ticks; i++) {
        const idx = Math.min(sampled.length - 1, Math.round((sampled.length - 1) * (i / ticks)));
        const d = new Date(sampled[idx].time * 1000);
        const label = `${d.getMonth() + 1}/${d.getDate()}`;
        ctx.fillText(label, xOf(idx), h - 6);
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [points, initialCapital]);

  return <canvas ref={canvasRef} className="h-full w-full" />;
}
