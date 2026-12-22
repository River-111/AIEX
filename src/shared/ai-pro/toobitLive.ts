export type Direction = 'LONG' | 'SHORT' | 'EMA';
export interface LiveOrder {
  symbol: string;
  side: 'BUY' | 'SELL';
  positionSide: Direction;
  quantity: string;
  price?: string;
  stopLoss?: string;
  takeProfit?: string;
}
export interface LiveReceipt {
  status: string;
  clientId: string;
  orderId?: string;
  executedQty?: string;
  avgPrice?: string;
  strategy: string;
  order: LiveOrder;
  action: 'OPEN' | 'CLOSE';
}
export interface LiveAccount {
  accountId: string;
  symbol: string;
  available: number;
  leverage: number;
  marginType: string;
  maxOrder: number;
  maxDaily: number;
  dailyUsed: number;
  maxLeverage: number;
  pending: number;
  protectionCount: number;
  positions: {
    direction: 'LONG' | 'SHORT';
    quantity: string;
    entry: string;
    pnl: string;
    stops: { type: string; price: string }[];
  }[];
  armed?: { symbol: string; strategy: string; until: number; budget: number };
  last?: LiveReceipt;
}
export interface LivePlan {
  id: string;
  expires: number;
  direction: Direction;
  action: 'OPEN' | 'CLOSE';
  leverage: number;
  budget: number;
  stopPct: number;
  takePct: number;
  hours: number;
  order?: LiveOrder;
}
export interface LiveResult { waiting?: boolean; until?: number; receipt?: LiveReceipt }

export async function liveRequest<T>(token: string, symbol: string, op: 'status' | 'preview' | 'confirm' | 'stop' | 'tick', params = {}): Promise<T> {
  let response;
  try {
    response = await fetch('http://127.0.0.1:17839/trade', {
      method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ ...params, op, symbol }), signal: AbortSignal.timeout(35000),
    });
  } catch {
    throw new Error('本机实盘服务连接失败。请检查 npm run toobit，如已提交请先到 Toobit 查单，切勿重复操作。');
  }
  const result = await response.json();
  if (!response.ok || result.error) throw new Error(result.error || '交易所状态未知，请先核对订单');
  return result;
}
