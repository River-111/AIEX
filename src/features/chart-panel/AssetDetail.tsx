import { PanelSkeleton } from '@/shared/ui/PanelSkeleton';
import { quotePrice } from './quotePrice';
import { useEffect, useState } from 'react';
import { SlidersHorizontal, Maximize2, Minimize2, ExternalLink } from 'lucide-react';
import { fetchBinanceCandles, fetchBinancePublicJson } from '@/shared/binance/publicRest';
import { useMarketStore } from '@/shared/binance/marketStore';
import { AssetNews } from './AssetNews';
import { cn } from '@/shared/lib/cn';
import { summarize } from './detailStats';
import type { ChartAsset } from './chartAssets';

export const assetSources: Record<string, [string,string]> = {
  BTC:['bitcoin','bitcoin.org'], ETH:['ethereum','ethereum.org'], SOL:['solana','solana.com'],
  BNB:['binancecoin','bnbchain.org'], XRP:['ripple','xrpl.org'], DOGE:['dogecoin','dogecoin.com'],
  ADA:['cardano','cardano.org'], AVAX:['avalanche-2','avax.network'], LINK:['chainlink','chain.link'], SUI:['sui','sui.io'],
  UNI:['uniswap','blog.uniswap.org'],
};
type Market = { id:string; image:string; market_cap:number; fully_diluted_valuation:number; circulating_supply:number; total_volume:number };
let cache: { until:number; request:Promise<Market[]> } | undefined;
function markets() {
  if (!cache || cache.until < Date.now()) {
    const ids = Object.values(assetSources).map(([id]) => id).join(',');
    const request = fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids='+ids, {
      signal: AbortSignal.timeout(8000),
    }).then(async r => {
      const data = r.ok && await r.json();
      return Array.isArray(data) ? data as Market[] : [];
    }).catch(() => []);
    cache = { until: Date.now()+300000, request };
  }
  return cache.request;
}
const compact = new Intl.NumberFormat('en-US',{ notation:'compact', maximumFractionDigits:2 });
const amount = (n?:number) => n != null && Number.isFinite(n) ? compact.format(n) : '—';
const signed = (n:number) => (n>0?'+':'') + n.toFixed(2)+'%';
type Stats = NonNullable<ReturnType<typeof summarize>>;
type Quote = { high24h:number; low24h:number; lastPrice:number; volume24hUsd:number; priceChangePercent:number };

const sections = ['合约数据','价格区间','均线趋势','相关快讯','阶段涨跌','季节性','市值与供应','项目简介'];
const defaults = ['合约数据','价格区间','相关快讯','阶段涨跌','项目简介'];
const storage = 'asset-detail-sections-v1';

function MonthTrace({ recent }: Pick<Stats, 'recent'>) {
  if (recent.length !== 30) return null;
  const low = Math.min(...recent);
  const span = Math.max(...recent) - low;
  const points = recent.map((close, i) => [3 + i * 4, span ? 36 - (close-low) / span * 32 : 20]);
  const end = points[points.length-1];
  const path = 'M' + points.map(pair => pair.join(' ')).join(' L');
  return <figure className="w-[32%] max-w-40 shrink-0 text-ai">
    <svg viewBox="0 0 122 42" aria-label="近 30 日收盘走势" role="img" className="w-full">
      <path d={path+' V41 H3 Z'} fill="currentColor" opacity=".09"/>
      <path d={path} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" fill="none"/>
      <circle cx={end[0]} cy={end[1]} r="2.6" fill="currentColor"/>
    </svg>
    <figcaption className="text-right text-[11px] text-muted-foreground">近 30 日</figcaption>
  </figure>;
}

function Range({ symbol, low, high, last }: { symbol:string; low:number; high:number; last:number }) {
  const pos = Math.min(100, Math.max(0, (last-low)/(high-low)*100));
  return <div>
    <div className="flex items-baseline justify-between">
      <span className="font-medium">24h 区间</span>
      <span className="text-xs text-muted-foreground">区间位置 <b className="text-ai">{pos.toFixed(0)}%</b></span>
    </div>
    <div className="relative my-2.5 h-1.5 rounded-full bg-muted-foreground/20">
      <div className="h-full rounded-full bg-ai/70" style={{width:pos+'%'}}/>
      {[25,50,75].map(mark => <span key={mark} className="absolute inset-y-0 w-0.5 bg-card" style={{left:mark+'%'}}/>)}
      <span className="absolute top-1/2 h-3.5 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-2 ring-card" style={{left:pos+'%'}}/>
    </div>
    <div className="flex justify-between text-xs text-muted-foreground"><span>低 {quotePrice(symbol, low)}</span><span>高 {quotePrice(symbol, high)}</span></div>
  </div>;
}

function Seasonality({lines}: Pick<Stats,'lines'>) {
  const [hidden, hide] = useState<number[]>([]);
  const shown = lines.filter(l => !hidden.includes(l.year));
  const values = shown.flatMap(l => l.points.map(p => p.y));
  const max = Math.max(1,...values), min = Math.min(0,...values);
  const y = (v:number) => 8+(max-v)/(max-min)*110;
  const colors = ['text-ai','text-buy','text-warning'];
  return <div>
    <div className="flex justify-between text-[10px] text-muted-foreground"><span>年初以来</span>{signed(min)} ～ {signed(max)}</div>
    <svg viewBox="0 0 366 128" className="my-1 w-full" aria-label="各年累计涨跌幅">
      {[91,182,274].map(x=><path key={x} d={`M${x} 0v128`} stroke="var(--border)" strokeDasharray="4 5"/>)}
      <path d={`M0 ${y(0)}h366`} stroke="var(--muted-foreground)" opacity=".5"/>
      {lines.map((l,i)=>hidden.includes(l.year)?null:<polyline key={l.year} fill="none" className={colors[i]} stroke="currentColor"
        strokeWidth={i===0?2.5:1.2} points={l.points.map(p=>p.x+','+y(p.y)).join(' ')}/>)}
    </svg>
    <div className="grid grid-cols-4 text-muted-foreground">{[1,4,7,10].map(m=><span key={m}>{m}月</span>)}</div>
    <div className="mt-3 flex justify-center gap-5">{lines.map((l,i)=><button key={l.year}
      aria-pressed={!hidden.includes(l.year)} className={cn(colors[i],hidden.includes(l.year)&&'opacity-40')}
      onClick={()=>hide(hidden.includes(l.year)?hidden.filter(v=>v!==l.year):shown.length>1?[...hidden,l.year]:hidden)}>● {l.year}</button>)}</div>
  </div>;
}

function Trend({symbol,signals,last}:Pick<Stats,'signals'> & {symbol:string;last:number}) {
  return <div className="grid grid-cols-5 gap-1">
    {signals.map(({n,value})=><div key={n} className="text-center" title={quotePrice(symbol, value)}>
      <div className="text-muted-foreground">MA{n}</div>
      <div className={cn('mt-1 border-t-2 pt-1', !value ? 'border-border' : last>=value ? 'border-buy text-buy' : 'border-sell text-sell')}>
        {value ? signed((last/value-1)*100) : '—'}
      </div>
    </div>)}
  </div>;
}

export function AssetDetail({asset,quote,profile,visible,expanded,toggle}:{
  asset:ChartAsset; quote?:Quote; profile:string; visible:boolean; expanded:boolean; toggle:()=>void;
}) {
  const [editing, edit] = useState(false);
  const [enabled, setEnabled] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storage) ?? 'null');
      if (Array.isArray(saved)) return sections.filter(name => saved.includes(name));
    } catch { /* Use defaults for invalid settings. */ }
    return defaults;
  });
  const show = (name:string) => enabled.includes(name);
  function configure(next:string[]) {
    setEnabled(next);
    localStorage.setItem(storage, JSON.stringify(next));
  }
  const symbol = asset.id;
  const core = useMarketStore(s=>asset.coreSymbol ? s.tickers[asset.coreSymbol] : undefined);
  const [remoteRate, setRate] = useState<number>();
  const rate = core && Number.isFinite(core.markPrice) ? core.fundingRate : remoteRate;
  const seasonal = show('季节性');
  const needHistory = show('均线趋势') || show('季节性') || show('阶段涨跌');
  const needOi = show('合约数据');
  const needMarket = show('市值与供应');
  const coin = symbol.replace('USDT','');
  const [id,site] = assetSources[coin] ?? [];
  const [stats,setStats] = useState<Stats>();
  const [market,setMarket] = useState<Market>();
  const [oi,setOi] = useState<number>();
  const [failed,fail] = useState(false);
  const [retry,reload] = useState(0);
  useEffect(()=>{
    if (!visible || !asset.binanceSymbol) return;
    const controller = new AbortController();
    const {signal} = controller;
    function refresh() {
      if (needMarket) void markets().then(rows=>{if (!signal.aborted) setMarket(rows.find(m=>m.id===id));});
      if (needOi && (!asset.coreSymbol || !Number.isFinite(useMarketStore.getState().tickers[asset.coreSymbol]?.markPrice))) {
        void fetchBinancePublicJson<{lastFundingRate:string}>('/fapi/v1/premiumIndex?symbol='+symbol,signal)
          .then(r=>{ if (!signal.aborted) setRate(+r.lastFundingRate); })
          .catch(()=>{ if (!signal.aborted) setRate(undefined); });
      }
      if (needOi) void fetchBinancePublicJson<{openInterest:string}>('/fapi/v1/openInterest?symbol='+symbol,signal)
        .then(r=>{if (!signal.aborted) setOi(+r.openInterest);})
        .catch(()=>{if (!signal.aborted) setOi(undefined);});
      if (needHistory) void fetchBinanceCandles(symbol,'1d',seasonal ? 1100 : 370,signal).then(bars=>{
        if (signal.aborted) return;
        setStats(summarize(bars)); fail(false);
      }).catch(()=>{if (!signal.aborted) fail(true);});
    }
    refresh();
    const timer = window.setInterval(refresh,300000);
    return ()=>{ controller.abort(); clearInterval(timer); };
  },[asset.binanceSymbol,id,symbol,visible,retry,asset.coreSymbol,needHistory,needOi,needMarket,seasonal]);
  const last = quote?.lastPrice ?? stats?.latest.close;
  const pct = quote?.volume24hUsd ? quote.priceChangePercent : undefined;
  const rows = [
    ['全球市值 · USD',amount(market?.market_cap)],
    ['完全稀释市值 · USD',amount(market?.fully_diluted_valuation)],
    ['全球 24h 交易量 / 市值',market?.market_cap && market.total_volume != null ? (market.total_volume/market.market_cap).toFixed(4) : '—'],
    ['流通供应量 · '+coin,amount(market?.circulating_supply)],
  ];
  const changes = stats?.performance.map(({ name, base }) => ({
    name, value: base && last ? (last/base-1)*100 : undefined,
  })) ?? [];
  const scale = Math.max(1,...changes.map(item => Math.abs(item.value ?? 0)));
  return <article className="market-rail @container min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden px-4 pb-16 text-[13px] leading-5 font-tabular [&_section]:border-t [&_section]:border-border/55 [&_section]:py-3.5 [&_h3]:mb-3 [&_h3]:font-semibold">
    <header className="py-3">
      <div className="flex items-center gap-1">
        <b className="text-[15px]">{asset.label}</b>
        <span className="ml-1 truncate text-muted-foreground">{asset.nameZh} · {asset.binanceSymbol?'币安永续':asset.tvSymbol}</span>
        {asset.binanceSymbol && <button onClick={()=>edit(!editing)} aria-label="编辑详情模块" aria-expanded={editing}
          className={cn('ml-auto rounded-md p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground',editing && 'bg-muted text-ai')}><SlidersHorizontal size={16}/></button>}
        <button onClick={toggle} aria-label={expanded?'恢复币种列表':'展开详情'} className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground">
          {expanded?<Minimize2 size={16}/>:<Maximize2 size={16}/>}
        </button>
      </div>
      {asset.binanceSymbol && <div className="mt-1 flex items-center justify-between gap-2">
        <div>
          <strong className="text-[26px] leading-8 font-semibold tracking-tight @[380px]:text-[30px]">{quotePrice(symbol, last)}</strong>
          <span className="ml-1.5 text-xs text-muted-foreground">USDT</span>
          <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
            <span className={cn('text-sm font-semibold',pct!=null && (pct>=0?'text-buy':'text-sell'))}>{pct==null?'—':signed(pct)}</span>
            24h 涨跌
          </div>
        </div>
        {needHistory && stats && <MonthTrace recent={stats.recent}/>}
      </div>}
    </header>
    {!asset.binanceSymbol ? <p>美股详情请查看左侧 TradingView 图表。</p> : <>
      {editing && <section>
        <div className="mb-3 flex items-center justify-between"><b>显示内容</b>
          <button className="text-ai" onClick={()=>configure(defaults)}>恢复默认</button></div>
        <div className="grid grid-cols-2 gap-2">{sections.map(name=><label key={name} className="flex cursor-pointer items-center gap-2 rounded-md bg-muted p-2">
          <input type="checkbox" className="accent-ai" checked={show(name)}
            onChange={()=>configure(show(name)?enabled.filter(v=>v!==name):[...enabled,name])}/>{name}
        </label>)}</div>
        <button className="mt-3 w-full rounded-md bg-secondary py-2" onClick={()=>edit(false)}>完成</button>
      </section>}
      {needOi && <section className="grid grid-cols-3 gap-1">
        {[
          ['资金费率',rate!=null && Number.isFinite(rate)?(rate*100).toFixed(4)+'%':'—'],
          ['未平仓 · '+coin,amount(oi)],
          ['24h 成交额',amount(quote?.volume24hUsd||undefined)],
        ].map(([label,value],i)=><div key={label} className={cn(i===1 && "text-center", i===2 && "text-right")} title={i===2?"24h 成交额（USDT）":label}>
          <div className="text-xs text-muted-foreground">{label}</div><div className="mt-1 text-sm font-semibold @[380px]:text-[15px]">{value}</div>
        </div>)}
      </section>}
      {show('价格区间') && <section>{quote && quote.high24h>quote.low24h ?
        <Range symbol={symbol} low={quote.low24h} high={quote.high24h} last={quote.lastPrice}/> : <span className="text-muted-foreground">24h 区间暂无数据</span>}</section>}
      {needHistory && failed && <button className="text-warning" onClick={()=>{fail(false);reload(retry+1);}}>日线更新失败 · 点击重试</button>}
      {needHistory && !stats && !failed && <PanelSkeleton shape="metrics" label="正在获取历史日线" className="h-44 shrink-0" />}
      {show('均线趋势') && stats && last && <section><h3>现价相对日均线</h3><Trend symbol={symbol} signals={stats.signals} last={last}/></section>}
      {needMarket && <section><h3>市值与供应</h3>
        <dl className="space-y-2.5">{rows.map(([label,value])=><div key={label} className="flex justify-between">
          <dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd>
        </div>)}</dl>
        <a href={`https://www.coingecko.com/en/coins/${id}`} target="_blank" rel="noreferrer" className="mt-3 block text-muted-foreground">
          全球数据 · CoinGecko {market?'↗':'暂不可用 ↗'}
        </a>
      </section>}
      {show('阶段涨跌') && changes.length > 0 && <section>
        <h3>阶段涨跌</h3>
        <div className="grid grid-cols-3 gap-x-4 gap-y-3 @[470px]:grid-cols-6 @[470px]:gap-x-2">
          {changes.map(({ name, value }) => <div key={name} className="min-w-0">
            <div className="text-xs text-muted-foreground">{name}</div>
            <div className={cn('my-1 font-semibold',value!=null && (value>=0?'text-buy':'text-sell'))}>
              {value==null?'—':signed(value)}
            </div>
            <div className="h-1 rounded-full bg-muted-foreground/15">
              {value!=null && <div className={cn('h-full rounded-full',value>=0?'bg-buy/85':'bg-sell/85')}
                style={{width:Math.abs(value)/scale*100+'%'}}/>}
            </div>
          </div>)}
        </div>
      </section>}
      {show('相关快讯') && visible && <AssetNews coin={coin} name={asset.nameZh} domain={site} />}
      {seasonal && stats && <section><h3>季节性</h3>{stats.lines.length ? <Seasonality lines={stats.lines}/> : '缺少年初日线'}</section>}
      {show('项目简介') && <section><h3>项目简介</h3><p className="mb-3 leading-relaxed text-muted-foreground">{profile}</p>
        {site && <a className="inline-flex items-center gap-1 text-ai" href={'https://'+site} target="_blank" rel="noreferrer">{site}<ExternalLink size={13}/></a>}
      </section>}
    </>}
  </article>;
}
