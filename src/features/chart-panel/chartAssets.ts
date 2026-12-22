import { US_STOCKS } from '../../shared/paper-engine/cashMarket.ts';
import type { SymbolCode } from '@/shared/binance/types';

export type AssetCategory = 'crypto' | 'stock' | 'spot';

export interface ChartAsset {
  id: string;
  label: string;
  nameZh: string;
  category: AssetCategory;
  tvSymbol: string;
  /** 币安 U 本位合约代码（加密货币使用本地高速 K 线引擎） */
  binanceSymbol?: string;
  /** 对应交易台核心可模拟交易币种 */
  coreSymbol?: SymbolCode;
}

export const CRYPTO_ASSETS: ChartAsset[] = [
  {
    id: 'BTCUSDT',
    label: 'BTC/USDT',
    nameZh: '比特币',
    category: 'crypto',
    tvSymbol: 'BINANCE:BTCUSDT.P',
    binanceSymbol: 'BTCUSDT',
    coreSymbol: 'BTCUSDT',
  },
  {
    id: 'ETHUSDT',
    label: 'ETH/USDT',
    nameZh: '以太坊',
    category: 'crypto',
    tvSymbol: 'BINANCE:ETHUSDT.P',
    binanceSymbol: 'ETHUSDT',
    coreSymbol: 'ETHUSDT',
  },
  {
    id: 'SOLUSDT',
    label: 'SOL/USDT',
    nameZh: 'Solana',
    category: 'crypto',
    tvSymbol: 'BINANCE:SOLUSDT.P',
    binanceSymbol: 'SOLUSDT',
    coreSymbol: 'SOLUSDT',
  },
  {
    id: 'BNBUSDT',
    label: 'BNB/USDT',
    nameZh: '币安币',
    category: 'crypto',
    tvSymbol: 'BINANCE:BNBUSDT.P',
    binanceSymbol: 'BNBUSDT',
  },
  {
    id: 'XRPUSDT',
    label: 'XRP/USDT',
    nameZh: '瑞波币',
    category: 'crypto',
    tvSymbol: 'BINANCE:XRPUSDT.P',
    binanceSymbol: 'XRPUSDT',
  },
  {
    id: 'DOGEUSDT',
    label: 'DOGE/USDT',
    nameZh: '狗狗币',
    category: 'crypto',
    tvSymbol: 'BINANCE:DOGEUSDT.P',
    binanceSymbol: 'DOGEUSDT',
  },
  {
    id: 'ADAUSDT',
    label: 'ADA/USDT',
    nameZh: '艾达币',
    category: 'crypto',
    tvSymbol: 'BINANCE:ADAUSDT.P',
    binanceSymbol: 'ADAUSDT',
  },
  {
    id: 'AVAXUSDT',
    label: 'AVAX/USDT',
    nameZh: '雪崩',
    category: 'crypto',
    tvSymbol: 'BINANCE:AVAXUSDT.P',
    binanceSymbol: 'AVAXUSDT',
  },
  {
    id: 'LINKUSDT',
    label: 'LINK/USDT',
    nameZh: 'Chainlink',
    category: 'crypto',
    tvSymbol: 'BINANCE:LINKUSDT.P',
    binanceSymbol: 'LINKUSDT',
  },
  {
    id: 'SUIUSDT',
    label: 'SUI/USDT',
    nameZh: 'Sui',
    category: 'crypto',
    tvSymbol: 'BINANCE:SUIUSDT.P',
    binanceSymbol: 'SUIUSDT',
  },
  {
    id: 'UNIUSDT',
    label: 'UNI/USDT',
    nameZh: 'Uniswap',
    category: 'crypto',
    tvSymbol: 'BINANCE:UNIUSDT.P',
    binanceSymbol: 'UNIUSDT',
  },
];

for (const asset of CRYPTO_ASSETS) asset.coreSymbol = asset.id;

export const STOCK_ASSETS: ChartAsset[] = US_STOCKS.map(([id, nameZh, exchange]) => ({
  id, label: id, nameZh, category: 'stock', tvSymbol: exchange + ':' + id,
}));

export const SPOT_ASSETS: ChartAsset[] = CRYPTO_ASSETS.map(({id,label,nameZh})=>({
  id:'SPOT:'+id, label, nameZh, category:'spot', tvSymbol:'BINANCE:'+id,
}));
export const ALL_CHART_ASSETS: ChartAsset[] = [...CRYPTO_ASSETS, ...SPOT_ASSETS, ...STOCK_ASSETS];

export function findChartAsset(id: string): ChartAsset {
  const known = ALL_CHART_ASSETS.find(a => a.id === id);
  if (known) return known;
  if (!/^[\p{L}0-9_]+USDT$/u.test(id)) return CRYPTO_ASSETS[0];
  const base = id.slice(0, -4);
  return { id, label: base + '/USDT', nameZh: base, category: 'crypto',
    tvSymbol: 'BINANCE:' + id + '.P', binanceSymbol: id, coreSymbol: id };
}
