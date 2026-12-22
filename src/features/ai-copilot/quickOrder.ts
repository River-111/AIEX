import type { Position } from '@/shared/paper-engine/paperStore';
import type { SymbolTicker } from '@/shared/binance/types';

export interface QuickOrder {
  symbol: string;
  side: 'LONG' | 'SHORT';
  quantity?: string;
  unit: 'BASE' | 'NOTIONAL' | 'MARGIN' | 'DEFAULT';
  leverage: string;
  stopLoss?: number;
  takeProfit?: number;
  reduction?: {id:string; original:number; percent:number};
}

const positive = (v:unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v>0;
export function manualPositions(positions:Position[]) {
  return positions.filter(p=>p.source==='MANUAL' && !p.subAccountId && !p.pendingCloseReason)
    .map(({id,symbol,side,size,openedAt})=>({id,symbol,side,size,openedAt}));
}

// Only validated data may become an editable draft. No execution capability here.
export function validateIntent(raw:unknown, contracts:readonly string[], positions:ReturnType<typeof manualPositions>):
  {order?:QuickOrder; content:string} | undefined {
  const invalid = {content:'无法核实交易参数，未下单。请补充币种、方向、数量或金额单位。'};
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) return invalid;
  const v = raw as Record<string,unknown>;
  const exact = (...keys:string[]) => Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k));
  if (v.action==='OTHER' && exact('action')) return;
  if (v.action==='ASK' && exact('action','question') && typeof v.question==='string' && v.question.trim())
    return {content:'未下单。'+v.question.slice(0,240)};
  if (v.action==='REDUCE' && exact('action','positionId','percent')) {
    const p=positions.find(p=>p.id===v.positionId);
    if (!p || !positive(v.percent) || v.percent>100) return invalid;
    return {content:'请核对主账户手动仓位与平仓比例。',order:{
      symbol:p.symbol,side:p.side,unit:'BASE',leverage:'1',reduction:{id:p.id,original:p.size,percent:v.percent},
    }};
  }
  const {symbol,side,unit,amount,leverage,stopLoss,takeProfit}=v;
  if (v.action!=='OPEN' || !exact('action','symbol','side','unit','amount','leverage','stopLoss','takeProfit')) return invalid;
  if (typeof symbol!=='string' || !symbol.endsWith('USDT') || !contracts.includes(symbol))
    return {content:'没有找到对应的 USDT 永续合约，请核对币种。未下单。'};
  if ((side!=='LONG' && side!=='SHORT') ||
      (unit!=='BASE' && unit!=='NOTIONAL' && unit!=='MARGIN' && unit!=='DEFAULT') ||
      (unit==='DEFAULT' ? amount!==null : !positive(amount)) ||
      (leverage!==null && (!positive(leverage)||!Number.isSafeInteger(leverage))) ||
      (stopLoss!==null && !positive(stopLoss)) || (takeProfit!==null && !positive(takeProfit))) return invalid;
  return {content:'请核对模拟市价单，点击确认后才会提交。',order:{
    symbol,side,unit,quantity:amount===null?undefined:String(amount),leverage:String(leverage??1),
    stopLoss:stopLoss??undefined,takeProfit:takeProfit??undefined,
  }};
}

export function baseSize(unit:QuickOrder['unit'],amount:number,price:number,leverage:number,digits:number) {
  if (unit==='BASE'||unit==='DEFAULT') return amount;
  const scale=10**digits;
  return Math.floor(amount*(unit==='MARGIN'?leverage:1)/price*scale)/scale;
}

export function quickPrice(symbol: string, ticker?: SymbolTicker, now = Date.now()) {
  if (ticker?.symbol !== symbol || !ticker.tradeTime || Math.abs(now - ticker.tradeTime) > 5000) return;
  if (Number.isFinite(ticker.lastPrice) && ticker.lastPrice > 0) return ticker.lastPrice;
}
