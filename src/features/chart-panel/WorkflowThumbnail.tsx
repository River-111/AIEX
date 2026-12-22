import { memo } from 'react';
import { cn } from '@/shared/lib/cn';
import { labels, type DeskLayout, type Pane } from './deskLayout';
import type { Study } from './studyCatalog';

export type BuiltinWorkflowVisual =
  | 'studio'
  | 'risk'
  | 'ai-squeeze'
  | 'ai-whale-autopilot'
  | 'ai-macro-etf'
  | 'liquidation-xray'
  | 'orderflow-micro'
  | 'capital-flow'
  | 'trend-follow'
  | 'data-command'
  | 'clean-chart';

function CockpitShell({
  badge,
  accent = 'default',
  children,
}: {
  badge?: string;
  accent?: 'ai' | 'default';
  children: React.ReactNode;
}) {
  return (
    <div
      aria-hidden
      className={cn(
        'relative h-[104px] w-full overflow-hidden rounded-lg border bg-background/95 select-none',
        accent === 'ai' ? 'border-ai/30' : 'border-border/80',
      )}
    >
      {children}
      {badge && (
        <span
          className={cn(
            'pointer-events-none absolute right-1.5 top-1.5 rounded px-1.5 py-[1px] font-tabular text-[8.5px] font-semibold tracking-tight backdrop-blur-[2px]',
            accent === 'ai'
              ? 'border border-ai/35 bg-ai/18 text-ai'
              : 'border border-border/70 bg-popover/90 text-muted-foreground',
          )}
        >
          {badge}
        </span>
      )}
    </div>
  );
}

/** 1. AI 猎杀清算 · 反转狙击 */
function AiSqueezeThumb() {
  const candles = [
    { x: 10, o: 36, c: 42, h: 33, l: 45, up: false },
    { x: 20, o: 42, c: 49, h: 40, l: 53, up: false },
    { x: 30, o: 49, c: 58, h: 47, l: 71, up: false }, // 插针扫爆清算带
    { x: 40, o: 58, c: 44, h: 41, l: 61, up: true },
    { x: 50, o: 44, c: 35, h: 32, l: 46, up: true },
    { x: 60, o: 35, c: 38, h: 33, l: 41, up: false },
    { x: 70, o: 38, c: 26, h: 22, l: 40, up: true },
    { x: 80, o: 26, c: 19, h: 15, l: 28, up: true },
  ];
  return (
    <CockpitShell badge="15m · AI 资金引力云">
      <div className="grid h-full grid-cols-[1.45fr_1fr] gap-px bg-border/60">
        {/* 左舱：双极 2D AI 资金引力云 + 引力中枢脊线 + 插针反转 K 线 */}
        <div className="relative bg-background p-1.5">
          <svg className="h-full w-full" viewBox="0 0 100 92" preserveAspectRatio="none">
            <path d="M0 24H100 M0 48H100 M0 72H100" stroke="var(--border)" strokeWidth="0.6" opacity="0.6" />
            {/* 上方空头压盘引力云（红→琥珀） */}
            <rect x="0" y="9" width="96" height="10" rx="2" fill="var(--sell)" opacity="0.22" />
            <rect x="14" y="12" width="76" height="4" rx="1.2" fill="var(--warning)" opacity="0.72" />
            {/* 下方多头承接引力云（绿→AI 亮核） */}
            <rect x="0" y="56" width="88" height="12" rx="2" fill="var(--buy)" opacity="0.22" />
            <rect x="8" y="61" width="58" height="4.5" rx="1.2" fill="var(--ai)" opacity="0.68" />
            {/* AI 筹码引力中枢脊线 */}
            <path d="M4 44 Q32 48 56 38 T96 28" fill="none" stroke="var(--ai)" strokeWidth="1.2" strokeDasharray="2.5 2" opacity="0.9" />
            {/* 扫损反转标注圆环 */}
            <circle cx="30" cy="67" r="5" fill="var(--buy)" fillOpacity="0.18" stroke="var(--buy)" strokeWidth="0.9" />
            {candles.map((k) => {
              const col = k.up ? 'var(--buy)' : 'var(--sell)';
              return (
                <g key={k.x}>
                  <line x1={k.x} y1={k.h} x2={k.x} y2={k.l} stroke={col} strokeWidth="1" />
                  <rect x={k.x - 2.6} y={Math.min(k.o, k.c)} width="5.2" height={Math.max(2.4, Math.abs(k.c - k.o))} rx="0.7" fill={col} />
                </g>
              );
            })}
            {/* 底部强平脉冲与 CVD 背离折线 */}
            <line x1="0" y1="76" x2="100" y2="76" stroke="var(--border)" strokeWidth="0.7" />
            {[10, 20, 30, 40, 50, 60, 70, 80].map((x, idx) => (
              <rect
                key={x}
                x={x - 1.8}
                y={idx === 2 ? 78 : 85}
                width="3.6"
                height={idx === 2 ? 12 : 5}
                rx="0.5"
                fill={idx <= 2 ? 'var(--sell)' : 'var(--buy)'}
                opacity={idx === 2 ? 0.95 : 0.55}
              />
            ))}
            <path d="M6 88 L20 86 L30 82 L45 80 L65 78 L86 76" fill="none" stroke="var(--ai)" strokeWidth="1.2" />
          </svg>
        </div>
        {/* 右舱：上盘口吸收 + 下 AI 狙击剧本 */}
        <div className="grid grid-rows-2 gap-px bg-border/60">
          <div className="flex flex-col justify-between bg-card/90 p-1.5 pt-5 font-tabular text-[7px]">
            <div className="relative flex justify-between px-1">
              <span className="absolute inset-y-0 right-0 w-[68%] bg-sell/20" />
              <span className="relative text-sell">94,840</span>
              <span className="relative text-muted-foreground">4.2B</span>
            </div>
            <div className="relative flex justify-between px-1">
              <span className="absolute inset-y-0 right-0 w-[88%] bg-buy/22" />
              <span className="relative font-semibold text-buy">94,810</span>
              <span className="relative text-buy">大单吸收</span>
            </div>
          </div>
          <div className="flex flex-col justify-between bg-card p-1.5 font-tabular">
            <div className="flex items-center justify-between text-[7.5px]">
              <span className="font-semibold text-ai">AI 反手狙击</span>
              <span className="rounded bg-buy/20 px-1 text-[7px] text-buy">R:R 2.8</span>
            </div>
            <div className="grid grid-cols-2 gap-1 text-[7px]">
              <span className="rounded bg-buy/15 px-1 py-[1px] text-center text-buy">TP +2.4%</span>
              <span className="rounded bg-sell/15 px-1 py-[1px] text-center text-sell">SL -0.85%</span>
            </div>
          </div>
        </div>
      </div>
    </CockpitShell>
  );
}

/** 2. AI 巨鲸共振 · 无人托管 */
function AiWhaleAutopilotThumb() {
  return (
    <CockpitShell badge="AUTO · 巨鲸共振" accent="ai">
      <div className="grid h-full grid-cols-[1.35fr_1fr] gap-px bg-border/60">
        {/* 左舱：EMA + 布林带 + OI 增仓 */}
        <div className="bg-background p-1.5">
          <svg className="h-full w-full" viewBox="0 0 100 92" preserveAspectRatio="none">
            <defs>
              <linearGradient id="wf-oi-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--ai)" stopOpacity="0.34" />
                <stop offset="100%" stopColor="var(--ai)" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {/* 布林通道填充 */}
            <path
              d="M4 46 Q30 34 55 24 T96 10 L96 32 Q65 40 35 54 L4 62 Z"
              fill="var(--ai)"
              fillOpacity="0.1"
            />
            <path d="M4 46 Q30 34 55 24 T96 10" fill="none" stroke="var(--ai)" strokeWidth="0.9" strokeDasharray="2 1.5" opacity="0.65" />
            <path d="M4 62 Q35 54 65 40 T96 32" fill="none" stroke="var(--ai)" strokeWidth="0.9" strokeDasharray="2 1.5" opacity="0.65" />
            <path d="M4 54 Q32 44 58 32 T96 20" fill="none" stroke="var(--warning)" strokeWidth="1.3" />
            <path d="M4 57 L16 51 L26 53 L38 43 L48 45 L62 31 L74 34 L86 21 L95 17" fill="none" stroke="var(--buy)" strokeWidth="1.6" />
            {/* 底部 OI 阶梯面积 */}
            <line x1="0" y1="68" x2="100" y2="68" stroke="var(--border)" strokeWidth="0.7" />
            <path d="M4 88 L22 85 L40 82 L58 76 L78 73 L96 70 L96 90 L4 90 Z" fill="url(#wf-oi-grad)" />
            <path d="M4 88 L22 85 L40 82 L58 76 L78 73 L96 70" fill="none" stroke="var(--ai)" strokeWidth="1.3" />
          </svg>
        </div>
        {/* 右舱：上聪明钱多空共识 + 下自动托管收益曲线 */}
        <div className="grid grid-rows-2 gap-px bg-border/60">
          <div className="flex flex-col justify-between bg-card/90 p-1.5 pt-5 font-tabular">
            <div className="flex justify-between text-[7px]">
              <span className="text-buy">巨鲸多 74%</span>
              <span className="text-sell">空 26%</span>
            </div>
            <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="w-[74%] bg-buy" />
              <div className="w-[26%] bg-sell" />
            </div>
            <div className="truncate text-[6.8px] text-muted-foreground">否决门通过 · 快讯同向</div>
          </div>
          <div className="flex flex-col justify-between bg-card p-1.5 font-tabular">
            <div className="flex items-center justify-between text-[7.5px]">
              <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                <span className="size-1.5 rounded-full bg-buy" />
                托管巡航
              </span>
              <span className="font-semibold text-buy">+18.4%</span>
            </div>
            <svg className="h-5 w-full" viewBox="0 0 70 18" preserveAspectRatio="none">
              <path d="M2 15 C16 14, 24 10, 36 11 C48 12, 56 5, 68 3" fill="none" stroke="var(--buy)" strokeWidth="1.5" />
            </svg>
          </div>
        </div>
      </div>
    </CockpitShell>
  );
}

/** 3. AI 宏观脉冲 · 机构资金台 */
function AiMacroEtfThumb() {
  const etfBars = [
    { inH: 10, outH: 3 },
    { inH: 6, outH: 8 },
    { inH: 13, outH: 2 },
    { inH: 15, outH: 4 },
    { inH: 9, outH: 5 },
    { inH: 16, outH: 3 },
  ];
  return (
    <CockpitShell badge="1h · ETF × 宏观" accent="ai">
      <div className="grid h-full grid-cols-[1.35fr_1fr] gap-px bg-border/60">
        {/* 左舱：VPVR 筹码峰 + VWAP 均价突破 */}
        <div className="bg-background p-1.5">
          <svg className="h-full w-full" viewBox="0 0 100 92" preserveAspectRatio="none">
            {/* 右侧 VPVR 筹码分布横条 */}
            {[12, 22, 32, 42, 52, 62, 72].map((y, idx) => {
              const w = [14, 24, 38, 28, 18, 22, 12][idx];
              return (
                <rect
                  key={y}
                  x={100 - w}
                  y={y}
                  width={w}
                  height="6.5"
                  rx="1"
                  fill={idx === 2 ? 'var(--ai)' : 'var(--muted-foreground)'}
                  opacity={idx === 2 ? 0.38 : 0.18}
                />
              );
            })}
            {/* POC 价值中枢线 */}
            <line x1="0" y1="35" x2="100" y2="35" stroke="var(--warning)" strokeWidth="1" strokeDasharray="2.5 2" />
            <path d="M4 66 Q38 56 62 38 T94 16" fill="none" stroke="var(--ai)" strokeWidth="1.4" />
            <path d="M4 70 L18 63 L32 65 L46 50 L58 48 L70 30 L82 22 L94 13" fill="none" stroke="var(--buy)" strokeWidth="1.7" />
          </svg>
        </div>
        {/* 右舱：上 ETF 双向流入流出 + 下宏观脉冲 AI */}
        <div className="grid grid-rows-2 gap-px bg-border/60">
          <div className="flex flex-col justify-between bg-card/90 p-1.5 pt-5">
            <svg className="h-7 w-full" viewBox="0 0 72 28" preserveAspectRatio="none">
              <line x1="0" y1="15" x2="72" y2="15" stroke="var(--border)" strokeWidth="0.7" />
              {etfBars.map((b, i) => (
                <g key={i}>
                  <rect x={4 + i * 11} y={15 - b.inH} width="6" height={b.inH} rx="1" fill="var(--buy)" opacity="0.88" />
                  <rect x={4 + i * 11} y="15" width="6" height={b.outH} rx="1" fill="var(--sell)" opacity="0.82" />
                </g>
              ))}
            </svg>
            <div className="flex justify-between font-tabular text-[6.8px]">
              <span className="text-buy">ETF +$482M</span>
              <span className="text-warning">★★★ CPI</span>
            </div>
          </div>
          <div className="flex flex-col justify-between bg-card p-1.5 font-tabular">
            <div className="flex items-center justify-between text-[7.5px]">
              <span className="font-semibold text-warning">⚡ 15s 脉冲猎手</span>
              <span className="text-buy">88%</span>
            </div>
            <div className="rounded bg-ai/15 px-1.5 py-0.5 text-center text-[7px] font-medium text-ai">
              突破 POC · 顺势做多
            </div>
          </div>
        </div>
      </div>
    </CockpitShell>
  );
}

/** 4. 清算透视 */
function LiquidationXrayThumb() {
  const candles = [
    { x: 14, o: 42, c: 37, h: 34, l: 45, up: true },
    { x: 26, o: 37, c: 40, h: 35, l: 43, up: false },
    { x: 38, o: 40, c: 30, h: 27, l: 42, up: true },
    { x: 50, o: 30, c: 34, h: 28, l: 37, up: false },
    { x: 62, o: 34, c: 23, h: 19, l: 36, up: true },
    { x: 74, o: 23, c: 26, h: 20, l: 29, up: false },
    { x: 86, o: 26, c: 17, h: 12, l: 28, up: true },
    { x: 98, o: 17, c: 13, h: 10, l: 20, up: true },
    { x: 110, o: 13, c: 19, h: 11, l: 23, up: false },
    { x: 122, o: 19, c: 14, h: 10, l: 21, up: true },
  ];
  return (
    <CockpitShell badge="热力 · 强平 · OI">
      <svg className="h-full w-full" viewBox="0 0 150 96" preserveAspectRatio="none">
        <path d="M0 20H150 M0 40H150 M0 60H150" stroke="var(--border)" strokeWidth="0.6" opacity="0.55" />
        {/* 多层级清算热力光带 */}
        <rect x="8" y="9" width="128" height="7" rx="2" fill="var(--ai)" opacity="0.28" />
        <rect x="24" y="11" width="96" height="3.2" rx="1.2" fill="var(--warning)" opacity="0.9" />
        <rect x="0" y="27" width="84" height="5" rx="1.5" fill="var(--ai)" opacity="0.24" />
        <rect x="18" y="45" width="124" height="6" rx="1.5" fill="var(--sell)" opacity="0.24" />
        <rect x="44" y="46.8" width="76" height="2.4" rx="1" fill="var(--warning)" opacity="0.78" />
        {candles.map((k) => {
          const col = k.up ? 'var(--buy)' : 'var(--sell)';
          return (
            <g key={k.x}>
              <line x1={k.x} y1={k.h} x2={k.x} y2={k.l} stroke={col} strokeWidth="1.1" />
              <rect x={k.x - 3.2} y={Math.min(k.o, k.c)} width="6.4" height={Math.max(2.5, Math.abs(k.c - k.o))} rx="0.8" fill={col} />
            </g>
          );
        })}
        {/* 副图 1：实时强平多空脉冲 */}
        <line x1="0" y1="62" x2="150" y2="62" stroke="var(--border)" strokeWidth="0.8" />
        {Array.from({ length: 18 }, (_, i) => {
          const h = 3 + ((i * 13 + 5) % 11);
          const up = i % 3 !== 0;
          return (
            <rect
              key={i}
              x={8 + i * 7.8}
              y={up ? 75 - h : 75}
              width="4.2"
              height={h * 0.7}
              rx="0.6"
              fill={up ? 'var(--buy)' : 'var(--sell)'}
              opacity="0.8"
            />
          );
        })}
        {/* 副图 2：持仓量阶梯线 */}
        <path d="M6 92 L28 90 L52 87 L76 88 L98 83 L122 80 L144 78" fill="none" stroke="var(--ai)" strokeWidth="1.4" />
      </svg>
    </CockpitShell>
  );
}

/** 5. 订单流显微 */
function OrderflowMicroThumb() {
  return (
    <CockpitShell badge="足迹 · 深度 · CVD">
      <div className="grid h-full grid-cols-[1.5fr_1fr] gap-px bg-border/60">
        <div className="bg-background p-1.5">
          <svg className="h-full w-full" viewBox="0 0 104 92" preserveAspectRatio="none">
            {/* 足迹图簇（Footprint Clusters） */}
            {[14, 34, 54, 74].map((x, idx) => {
              const topY = [34, 26, 20, 14][idx];
              const up = idx !== 1;
              return (
                <g key={x}>
                  <rect
                    x={x - 7}
                    y={topY}
                    width="14"
                    height="28"
                    rx="1.5"
                    fill={up ? 'var(--buy)' : 'var(--sell)'}
                    fillOpacity="0.13"
                    stroke={up ? 'var(--buy)' : 'var(--sell)'}
                    strokeWidth="0.8"
                    strokeOpacity="0.6"
                  />
                  {[0, 1, 2, 3].map((row) => (
                    <g key={row}>
                      <rect x={x - 5.5} y={topY + 3 + row * 6} width="4.5" height="3.5" rx="0.5" fill="var(--sell)" opacity="0.65" />
                      <rect x={x + 1} y={topY + 3 + row * 6} width="4.8" height="3.5" rx="0.5" fill="var(--buy)" opacity="0.85" />
                    </g>
                  ))}
                </g>
              );
            })}
            {/* 右侧 VPVR 轮廓 */}
            {[14, 24, 34, 44, 54].map((y, i) => (
              <rect key={y} x={104 - [10, 18, 22, 14, 9][i]} y={y} width={[10, 18, 22, 14, 9][i]} height="6" fill="var(--ai)" opacity="0.28" />
            ))}
            <line x1="0" y1="68" x2="104" y2="68" stroke="var(--border)" strokeWidth="0.7" />
            <path d="M6 86 L24 83 L38 85 L56 77 L76 74 L96 70" fill="none" stroke="var(--buy)" strokeWidth="1.5" />
          </svg>
        </div>
        {/* 右侧：深度订单簿 + 逐笔 */}
        <div className="flex flex-col justify-between bg-card p-1.5 pt-5 font-tabular text-[7px]">
          {[78, 52, 30].map((w, i) => (
            <div key={'a' + i} className="relative flex justify-between px-1">
              <span className="absolute inset-y-0 right-0 bg-sell/20" style={{ width: `${w}%` }} />
              <span className="relative text-sell">94,82{4 - i}</span>
              <span className="relative text-muted-foreground">{(2.4 - i * 0.6).toFixed(1)}</span>
            </div>
          ))}
          <div className="border-y border-border/60 py-0.5 text-center text-[7.5px] font-bold text-buy">94,820.5</div>
          {[36, 64, 88].map((w, i) => (
            <div key={'b' + i} className="relative flex justify-between px-1">
              <span className="absolute inset-y-0 right-0 bg-buy/20" style={{ width: `${w}%` }} />
              <span className="relative text-buy">94,81{9 - i}</span>
              <span className="relative text-muted-foreground">{(0.9 + i * 0.8).toFixed(1)}</span>
            </div>
          ))}
        </div>
      </div>
    </CockpitShell>
  );
}

/** 6. 资金动向 */
function CapitalFlowThumb() {
  return (
    <CockpitShell badge="OI · CVD · 多空比">
      <svg className="h-full w-full" viewBox="0 0 150 96" preserveAspectRatio="none">
        <path d="M6 34 L20 29 L34 31 L50 22 L66 25 L84 16 L102 19 L122 11 L142 9" fill="none" stroke="var(--foreground)" strokeWidth="1.6" />
        {/* 三层合约资金副图 */}
        <line x1="0" y1="40" x2="150" y2="40" stroke="var(--border)" strokeWidth="0.7" />
        <path d="M6 56 L30 54 L54 50 L78 51 L104 45 L128 43 L144 42 L144 58 L6 58 Z" fill="var(--ai)" fillOpacity="0.22" />
        <path d="M6 56 L30 54 L54 50 L78 51 L104 45 L128 43 L144 42" fill="none" stroke="var(--ai)" strokeWidth="1.3" />

        <line x1="0" y1="60" x2="150" y2="60" stroke="var(--border)" strokeWidth="0.7" />
        <path d="M6 74 L26 71 L46 73 L70 67 L94 65 L118 62 L144 61" fill="none" stroke="var(--buy)" strokeWidth="1.4" />

        <line x1="0" y1="78" x2="150" y2="78" stroke="var(--border)" strokeWidth="0.7" />
        <path d="M6 90 H32 V86 H64 V88 H96 V83 H126 V81 H144" fill="none" stroke="var(--warning)" strokeWidth="1.3" />
      </svg>
    </CockpitShell>
  );
}

/** 7. 趋势跟踪 */
function TrendFollowThumb() {
  return (
    <CockpitShell badge="EMA · BOLL · MACD">
      <svg className="h-full w-full" viewBox="0 0 150 96" preserveAspectRatio="none">
        <path
          d="M6 48 Q45 34 82 22 T144 8 L144 28 Q96 36 52 52 L6 62 Z"
          fill="var(--ai)"
          fillOpacity="0.11"
        />
        <path d="M6 48 Q45 34 82 22 T144 8" fill="none" stroke="var(--ai)" strokeWidth="0.9" opacity="0.6" />
        <path d="M6 62 Q52 52 96 36 T144 28" fill="none" stroke="var(--ai)" strokeWidth="0.9" opacity="0.6" />
        <path d="M6 55 Q48 42 88 28 T144 16" fill="none" stroke="var(--warning)" strokeWidth="1.4" />
        <path d="M6 59 Q52 47 92 33 T144 21" fill="none" stroke="var(--ai)" strokeWidth="1.3" />
        <path d="M6 57 L22 50 L36 53 L54 40 L70 43 L88 29 L106 31 L126 17 L144 13" fill="none" stroke="var(--buy)" strokeWidth="1.7" />

        {/* MACD 副图 */}
        <line x1="0" y1="68" x2="150" y2="68" stroke="var(--border)" strokeWidth="0.7" />
        <line x1="0" y1="83" x2="150" y2="83" stroke="var(--border)" strokeWidth="0.5" strokeDasharray="2 2" />
        {[-5, -3, -1, 2, 5, 7, 8, 6, 4, 6, 8, 9].map((v, i) => (
          <rect
            key={i}
            x={10 + i * 11.2}
            y={v >= 0 ? 83 - v : 83}
            width="5.5"
            height={Math.abs(v)}
            rx="0.7"
            fill={v >= 0 ? 'var(--buy)' : 'var(--sell)'}
            opacity="0.72"
          />
        ))}
        <path d="M10 90 Q52 86 84 77 T142 72" fill="none" stroke="var(--ai)" strokeWidth="1.2" />
        <path d="M10 92 Q54 88 86 80 T142 75" fill="none" stroke="var(--warning)" strokeWidth="1.1" />
      </svg>
    </CockpitShell>
  );
}

/** 8. 全域数据情报台（左屏宏观数据主区 + 右上 ETF/聪明钱 + 右下快讯/日历） */
function DataCommandThumb() {
  const etf = [
    { u: 10, d: 4 },
    { u: 6, d: 8 },
    { u: 13, d: 3 },
    { u: 15, d: 4 },
    { u: 11, d: 3 },
  ];
  return (
    <CockpitShell badge="宏观 · ETF · 资讯">
      <div className="grid h-full grid-cols-[1.55fr_1fr] gap-px bg-border/60 font-tabular">
        {/* 左主区：市场风险偏好仪表盘 + 跨资产走势 */}
        <div className="flex flex-col justify-between bg-card p-1.5">
          <div className="flex items-center justify-between text-[7.5px]">
            <span className="font-semibold text-foreground">市场风险偏好</span>
            <span className="rounded bg-ai/15 px-1 text-[6.8px] font-semibold text-ai">64 偏多</span>
          </div>
          <svg className="h-10 w-full" viewBox="0 0 92 40" preserveAspectRatio="none">
            <path d="M2 32 L20 28 L38 19 L56 22 L74 12 L90 8" fill="none" stroke="var(--ai)" strokeWidth="1.5" />
            <path d="M2 36 L20 34 L38 28 L56 27 L74 22 L90 19" fill="none" stroke="var(--buy)" strokeWidth="1.2" opacity="0.8" />
            <path d="M2 20 L20 23 L38 25 L56 24 L74 30 L90 32" fill="none" stroke="var(--warning)" strokeWidth="1" strokeDasharray="2 2" opacity="0.7" />
          </svg>
          <div className="flex justify-between text-[6.6px] text-muted-foreground">
            <span>SPX · NDX · DXY</span>
            <span className="text-ai">AI 研报</span>
          </div>
        </div>
        {/* 右情报栏：上 ETF / 聪明钱 + 下快讯 / 日历 */}
        <div className="grid grid-rows-2 gap-px bg-border/60">
          <div className="flex flex-col justify-between bg-card/95 p-1.5 pt-4">
            <svg className="h-5 w-full" viewBox="0 0 64 22" preserveAspectRatio="none">
              <line x1="0" y1="12" x2="64" y2="12" stroke="var(--border)" strokeWidth="0.6" />
              {etf.map((b, i) => (
                <g key={i}>
                  <rect x={3 + i * 12} y={12 - b.u * 0.7} width="6" height={b.u * 0.7} rx="0.8" fill="var(--buy)" opacity="0.85" />
                  <rect x={3 + i * 12} y="12" width="6" height={b.d * 0.7} rx="0.8" fill="var(--sell)" opacity="0.8" />
                </g>
              ))}
            </svg>
            <div className="flex justify-between text-[6.6px]">
              <span className="text-buy">ETF +$418M</span>
              <span className="text-muted-foreground">聪明钱</span>
            </div>
          </div>
          <div className="flex flex-col justify-between bg-card p-1.5">
            <div className="flex items-center gap-1 text-[6.8px]">
              <span className="rounded bg-buy/18 px-1 text-buy">利多</span>
              <span className="truncate text-foreground/90">IBIT 持续净流入</span>
            </div>
            <div className="flex items-center justify-between text-[6.8px]">
              <span className="text-muted-foreground">20:30 CPI</span>
              <span className="text-warning">★★★</span>
            </div>
          </div>
        </div>
      </div>
    </CockpitShell>
  );
}

/** 9. 极简看盘 */
function CleanChartThumb({ withVolume = true }: { withVolume?: boolean }) {
  const candles = [
    { x: 14, o: 58, c: 50, h: 46, l: 62, up: true },
    { x: 26, o: 50, c: 55, h: 48, l: 58, up: false },
    { x: 38, o: 55, c: 43, h: 39, l: 57, up: true },
    { x: 50, o: 43, c: 37, h: 33, l: 46, up: true },
    { x: 62, o: 37, c: 42, h: 35, l: 46, up: false },
    { x: 74, o: 42, c: 31, h: 27, l: 44, up: true },
    { x: 86, o: 31, c: 35, h: 28, l: 38, up: false },
    { x: 98, o: 35, c: 23, h: 19, l: 37, up: true },
    { x: 110, o: 23, c: 18, h: 14, l: 26, up: true },
    { x: 122, o: 18, c: 21, h: 15, l: 25, up: false },
  ];
  return (
    <CockpitShell badge={withVolume ? '纯净量价' : '裸 K 图表'}>
      <svg className="h-full w-full" viewBox="0 0 150 96" preserveAspectRatio="none">
        <path d="M0 22H132 M0 46H132 M0 70H132 M44 0V96 M88 0V96" stroke="var(--border)" strokeWidth="0.6" opacity="0.55" />
        {candles.map((k, i) => {
          const col = k.up ? 'var(--buy)' : 'var(--sell)';
          const vol = 5 + ((i * 9 + 4) % 12);
          return (
            <g key={k.x}>
              <line x1={k.x} y1={k.h} x2={k.x} y2={k.l} stroke={col} strokeWidth="1.1" />
              <rect x={k.x - 3.2} y={Math.min(k.o, k.c)} width="6.4" height={Math.max(2.6, Math.abs(k.c - k.o))} rx="0.8" fill={col} />
              {withVolume && (
                <rect x={k.x - 2.8} y={94 - vol} width="5.6" height={vol} rx="0.5" fill={col} opacity="0.32" />
              )}
            </g>
          );
        })}
        <line x1="0" y1="21" x2="132" y2="21" stroke="var(--buy)" strokeWidth="0.8" strokeDasharray="2 2" />
        <rect x="132" y="16" width="18" height="10" rx="2" fill="var(--buy)" />
      </svg>
    </CockpitShell>
  );
}

export const WorkflowThumbnail = memo(function WorkflowThumbnail({
  visual,
}: {
  visual: BuiltinWorkflowVisual;
}) {
  switch (visual) {
    case 'studio':
      return (
        <CockpitShell>
          <div className="grid h-full grid-cols-[1fr_35%] text-[8px] text-muted-foreground">
            <div className="flex flex-col items-center justify-center">
              {['行情数据', '交易信号', '下单执行'].map((step, index) => (
                <div key={step} className="flex w-full flex-col items-center">
                  {index > 0 && <div className="h-2 w-px bg-muted-foreground/60" />}
                  <div className={cn('flex w-4/5 items-center gap-1.5 rounded border bg-card px-2 py-1',
                    index === 1 ? 'border-foreground/50 text-foreground' : 'border-border')}>
                    <span className={cn('size-1.5 rounded-full', index === 1 ? 'bg-buy' : 'bg-muted-foreground')} />
                    {step}
                  </div>
                </div>
              ))}
            </div>
            <div className="border-l border-border bg-card p-2">
              <div className="font-semibold text-foreground">交易信号</div>
              {['EMA 12', 'EMA 26'].map(label => <div key={label} className="mt-2 rounded bg-secondary px-1.5 py-1">{label}</div>)}
            </div>
          </div>
        </CockpitShell>
      );
    case 'risk':
      return (
        <CockpitShell>
          <div className="grid h-full grid-cols-[1fr_40%] gap-2 p-2 text-[8px] text-muted-foreground">
            <div className="rounded border border-border bg-card p-2">
              <div className="text-foreground">账户权益</div>
              <div className="mb-3 mt-1.5 h-1.5 w-2/3 rounded bg-foreground/60" />
              {['主账户', 'AI 交易账户'].map(label =>
                <div key={label} className="mt-1 flex items-center justify-between gap-1">{label}<span className="h-1 w-1/3 rounded bg-muted-foreground/40" /></div>)}
            </div>
            <div className="space-y-1.5 rounded border border-border bg-card p-2">
              <div className="text-foreground">风控限额</div>
              {['单笔', '杠杆', '日亏'].map((label, index) =>
                <div key={label} className="flex items-center gap-1.5">{label}
                  <div className="h-1 flex-1 rounded bg-secondary">
                    <div className="h-full rounded bg-muted-foreground" style={{ width: [60, 40, 75][index] + '%' }} />
                  </div>
                </div>)}
            </div>
          </div>
        </CockpitShell>
      );
    case 'ai-squeeze':
      return <AiSqueezeThumb />;
    case 'ai-whale-autopilot':
      return <AiWhaleAutopilotThumb />;
    case 'ai-macro-etf':
      return <AiMacroEtfThumb />;
    case 'liquidation-xray':
      return <LiquidationXrayThumb />;
    case 'orderflow-micro':
      return <OrderflowMicroThumb />;
    case 'capital-flow':
      return <CapitalFlowThumb />;
    case 'trend-follow':
      return <TrendFollowThumb />;
    case 'data-command':
      return <DataCommandThumb />;
    case 'clean-chart':
      return <CleanChartThumb />;
  }
});

/** 根据任意指标组合智能生成高精细缩略图（供用户自定义保存的指标模板使用） */
export function StudySetThumbnail({ ids }: { ids: Study[] }) {
  if (ids.includes('gravityCloud') || ids.includes('sniperPools') || ids.includes('sweepMarks') || ids.includes('sniperOrbit')) return <AiSqueezeThumb />;
  if (ids.includes('heat') || ids.includes('liquidations')) return <LiquidationXrayThumb />;
  if (ids.includes('footprint') || ids.includes('depth')) return <OrderflowMicroThumb />;
  if (ids.includes('oi') || ids.includes('cvd') || ids.includes('ratio')) return <CapitalFlowThumb />;
  if (ids.includes('ema') || ids.includes('boll') || ids.includes('macd') || ids.includes('ma')) return <TrendFollowThumb />;
  return <CleanChartThumb withVolume={ids.includes('volume')} />;
}

/** 迷你单窗格微缩骨架（供「我的工作流」多窗格树递归渲染真实终端质感，替代简陋色块） */
function MiniPaneCell({ pane }: { pane: Pane }) {
  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-col justify-between overflow-hidden rounded-[4px] border border-border/60 bg-card/90 p-1">
      <span className="truncate text-[8px] font-medium leading-none text-foreground/85">{labels[pane]}</span>
      {pane === 'chart' && (
        <svg className="mt-0.5 h-full w-full" viewBox="0 0 60 28" preserveAspectRatio="none">
          <path d="M2 22 L12 17 L22 19 L34 10 L46 13 L58 5" fill="none" stroke="var(--buy)" strokeWidth="1.5" />
        </svg>
      )}
      {pane === 'etf' && (
        <div className="flex items-end gap-0.5 pt-1">
          <span className="h-2.5 w-1.5 rounded-xs bg-buy/80" />
          <span className="h-1.5 w-1.5 rounded-xs bg-sell/80" />
          <span className="h-3 w-1.5 rounded-xs bg-buy/80" />
          <span className="h-2 w-1.5 rounded-xs bg-buy/80" />
        </div>
      )}
      {(pane === 'ai' || pane === 'auto' || pane === 'sniperConsole' || pane === 'absorptionTape') && (
        <div className="mt-auto h-1.5 w-full overflow-hidden rounded-full bg-ai/20">
          <div className="h-full w-3/4 bg-ai" />
        </div>
      )}
      {(pane === 'orderbook' || pane === 'trade' || pane === 'positions') && (
        <div className="mt-auto space-y-[2px]">
          <div className="h-1 w-4/5 rounded-xs bg-buy/45" />
          <div className="h-1 w-3/5 rounded-xs bg-sell/45" />
        </div>
      )}
      {(pane === 'smartmoney' || pane === 'market' || pane === 'favorites' || pane === 'news' || pane === 'calendar' || pane === 'marketData') && (
        <div className="mt-auto space-y-[2px]">
          <div className="h-1 w-full rounded-xs bg-muted-foreground/30" />
          <div className="h-1 w-2/3 rounded-xs bg-ai/45" />
        </div>
      )}
    </div>
  );
}

function LayoutTree({ node }: { node: DeskLayout }) {
  if ('tabs' in node) return <MiniPaneCell pane={node.active} />;
  return (
    <div className={cn('flex h-full min-h-0 min-w-0 gap-1', node.vertical && 'flex-col')}>
      <div className="min-h-0 min-w-0" style={{ flex: node.size }}>
        <LayoutTree node={node.first} />
      </div>
      <div className="min-h-0 min-w-0" style={{ flex: 100 - node.size }}>
        <LayoutTree node={node.second} />
      </div>
    </div>
  );
}

export function SmartLayoutPreview({ layout }: { layout: DeskLayout }) {
  return (
    <CockpitShell>
      <div className="h-full w-full p-1.5">
        <LayoutTree node={layout} />
      </div>
    </CockpitShell>
  );
}
