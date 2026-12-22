import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { fileURLToPath } from 'node:url';

const mod = { exports: {} };
new Function('module', buildSync({
  stdin: {contents: "export * from './quickOrder'; export * from './tradeIntent'", resolveDir:fileURLToPath(new URL('.',import.meta.url))},
  bundle: true, write: false, platform: 'node',
}).outputFiles[0].text)(mod);
const { validateIntent, quickPrice, baseSize, requestIntent } = mod.exports;
test('requires a recent positive trade on the requested contract', () => {
  const price = patch => quickPrice('BTCUSDT', { symbol: 'BTCUSDT', tradeTime: 9000, lastPrice: 46000, ...patch }, 10000);
  assert.equal(price({}), 46000);
  for (const patch of [{symbol:'ETHUSDT'}, {tradeTime:4999}, {tradeTime:undefined}, {lastPrice:NaN}, {lastPrice:0}])
    assert.equal(price(patch), undefined);
});

const open = {action:'OPEN',symbol:'XRPUSDT',side:'LONG',unit:'DEFAULT',amount:null,leverage:null,stopLoss:null,takeProfit:null};
const check = raw=>validateIntent(raw,['XRPUSDT'],[]);
test('DeepSeek receives colloquial wording and draft context, returning a draft only', async t=>{
  const context={history:[],request:'给我轻仓试下瑞波多头',activeSymbol:'BTCUSDT',positions:[],draft:{symbol:'XRPUSDT'}};
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    const body=JSON.parse(options.body);
    assert.equal(url,'/proxy-deepseek/chat/completions');
    assert.deepEqual(JSON.parse(body.messages[1].content),context);
    assert.equal(body.response_format.type,'json_object');
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(open)}}]});
  });
  const result=await requestIntent({model:'deepseek-chat',apiKey:'test'},context,new AbortController().signal);
  assert.equal(check(result).order.symbol,'XRPUSDT');
});
test('incomplete or unsafe model fields cannot become orders',()=>{
  for (const patch of [{side:'BUY'},{symbol:'UNKNOWN'},{amount:500},{limit:2},{leverage:1.2},{stopLoss:-1},{unit:'MARGIN'},{unit:'BASE',amount:'3'}])
    assert.equal(check({...open,...patch}).order,undefined);
  assert.equal(check({action:'OTHER'}),undefined);
  assert.equal(check({action:'ASK',question:'哪个合约？'}).order,undefined);
});
test('size uses the selected unit and rounds down',()=>{
  assert.equal(baseSize('MARGIN',100,3,2,1),66.6);
  assert.equal(baseSize('NOTIONAL',100,3,2,1),33.3);
  assert.equal(baseSize('BASE',100,3,2,1),100);
  assert.equal(check({...open,unit:'MARGIN',amount:100,stopLoss:1,takeProfit:3}).order.stopLoss,1);
});
test('reductions require an eligible position and an explicit percentage',()=>{
  const intent={action:'REDUCE',positionId:'one',percent:50};
  assert.equal(check(intent).order,undefined);
  const positions=[{id:'one',size:12,side:'SHORT',symbol:'XRPUSDT'}];
  assert.equal(validateIntent(intent,[],positions).order.reduction.original,12);
  assert.equal(validateIntent({...intent,percent:101},[],positions).order,undefined);
});
