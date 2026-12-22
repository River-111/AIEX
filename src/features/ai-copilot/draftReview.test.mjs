import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

const source=buildSync({
  entryPoints:[fileURLToPath(new URL('./tradeAssistantContext.ts',import.meta.url))],
  external:['@/shared/*','./autoTraderStore'],platform:'node',bundle:true,write:false,
}).outputFiles[0].text;
const draft={symbol:'BNBUSDT',side:'LONG',unit:'BASE',quantity:'2',leverage:'3'};
function fixture(data){
  const mod={exports:{}};
  const store=value=>({getState:()=>value});
  const mocks={
    '@/shared/binance/marketStore':{useMarketStore:store({
      activeSymbol:'UNIUSDT',contracts:['BNBUSDT','UNIUSDT'],tickers:{UNIUSDT:{lastPrice:4}},
    })},
    '@/shared/binance/decisionSnapshot':{getDecisionSnapshot:async symbol=>{
      assert.equal(symbol,draft.symbol);
      return data;
    }},
    '@/shared/paper-engine/paperStore':{usePaperStore:store({positions:[],tradeHistory:[],openOrders:[],availableBalance:100})},
    '@/shared/paper-engine/positionSelection':{usePositionSelection:store({})},
    './autoTraderStore':{useAutoTraderStore:store({config:{}})},
    '@/shared/lib/cn':{formatPrice:String},
    '@/shared/binance/contracts':{},
  };
  new Function('module','require',source)(mod,key=>mocks[key]??createRequire(import.meta.url)(key));
  return mod.exports;
}
test('UNI chart with a pending BNB long uses BNB order edits, averages and depth',async()=>{
  const api=fixture({symbol:draft.symbol,lastPrice:602,tradeTime:Date.now(),
    candles:Array.from({length:20},()=>({high:603,low:598,close:600})),bids:[{qty:3}],asks:[{qty:1}]});
  const {context}=await api.reviewDraft(draft);
  assert.deepEqual(context.requestedSymbols,['BNBUSDT']);
  assert.deepEqual(context.pendingDraft,draft);
  assert.equal(context.minuteMarket.avg20,600);
  assert.equal(context.minuteMarket.bidImbalancePct,75);
  assert.equal(context.trackedPrices[0].lastPrice,602);
  assert.deepEqual(api.makeTradeAssistantSnapshot('开个bnb多单').requestedSymbols,['BNBUSDT']);
});
test('missing BNB data never borrows the UNI quote',async()=>{
  const {context,fallback}=await fixture(null).reviewDraft(draft);
  assert.equal(context.trackedPrices[0].lastPrice,undefined);
  assert.match(fallback,/暂无新鲜报价/);
});
