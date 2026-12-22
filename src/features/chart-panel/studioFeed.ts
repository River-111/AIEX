import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { subscribeChartCandles as subscribeCandles } from './chartCache';
import type { BinanceChartInterval } from '@/shared/binance/publicRest';
import type { CandleBar } from '@/shared/binance/types';

type Event = Parameters<Parameters<typeof subscribeCandles>[2]>[1];
type Frame = { bars: readonly CandleBar[]; event:Event|'loading' };
const empty:Frame = {bars:[],event:'loading'};
export const messages = {
  loading:'获取历史行情…', snapshot:'', update:'', unavailable:'行情不可用',
  stale:'行情重连中 · 显示缓存',
};
export function useStudioFeed(symbol:string, interval:BinanceChartInterval, active:boolean) {
  const [attempt,retry] = useState(0);
  const [frame,set] = useState<Frame>(empty);
  useLayoutEffect(()=>{
    if (!active) return;
    let timer = 0;
    let next:readonly CandleBar[] = [];
    const off = subscribeCandles(symbol,interval,(bars,event)=>{
      next=bars;
      if (event==='update') {
        // Limit expensive overlays without throttling the market store or paper fills.
        if (!timer) timer=window.setTimeout(()=>{
          timer=0;
          set(prev=>({ bars:next, event:prev.event==='loading'||prev.event==='unavailable'?'update':prev.event }));
        },160);
      } else {
        window.clearTimeout(timer);
        timer=0;
        set({bars,event});
      }
    });
    return ()=>{off(); window.clearTimeout(timer);};
  },[symbol,interval,active,attempt]);
  const incomplete = frame.bars.length < 10 && (frame.event === 'stale' || frame.event === 'unavailable');
  useEffect(()=>{
    if (!active || !incomplete || attempt >= 2) return;
    const timer = window.setTimeout(()=>retry(n=>n+1), 6000 * (attempt+1));
    return ()=>window.clearTimeout(timer);
  },[active,incomplete,attempt]);
  return {...frame,retry:()=>retry(n=>n+1)};
}

export function useReplay(live:Frame['bars'], active:boolean) {
  const [snapshot,freeze] = useState<Frame['bars']>();
  const [cursor,seek] = useState(0);
  const [speed,rate] = useState(1);
  const [playing,play] = useState(false);
  const limit = snapshot?.length ?? 0;
  const snapshotRef = useRef(live);
  snapshotRef.current = live;
  function toggle(){
    play(false);
    if (snapshot) freeze(undefined);
    else {
      // Exclude the live, still-forming bar.
      const closed = snapshotRef.current.slice(0,-1);
      if (closed.length < 10) return;
      freeze(closed); seek(Math.floor(closed.length*0.55));
    }
  }
  useEffect(()=>{
    if (!active || cursor>=limit) { play(false); return; }
    if (!playing) return;
    const timer = window.setTimeout(()=>seek(i=>Math.min(i+1,limit)),1000/speed);
    return ()=>window.clearTimeout(timer);
  },[active,playing,cursor,limit,speed]);
  return {snapshot,limit,cursor,seek,speed,rate,playing,play,toggle};
}
