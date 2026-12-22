import test from 'node:test';
import assert from 'node:assert/strict';
import { captureChart, chartDetails, chartMark, checkPrice, sameChart } from './chartSnapshot.ts';
import { parseChart } from './chartIntent.ts';
import { generateDrawings, mergeDrawings } from './drawingModel.ts';

const bars = Array.from({length:100}, (_,i) => ({
  time:i*60, open:100+i, close:100+i, high:101+i, low:99+i, volume:10,
}));
const workspace = { id: 'desk', asset: {id:'DYNAMICUSDT'}, period:'1' };
const ctx = { workspace, bars, replay:false, status:'', liveEvent:'update' };

test('local chart analysis has the actual plotted levels, aligned flow and no implicit drawing', () => {
  const plan = parseChart('分析当前图表的支撑压力和风险回报');
  assert.equal(plan.analyze, true);
  assert.equal(plan.draw, undefined);
  const s = captureChart(ctx, true);
  assert.equal(s.symbol, 'DYNAMICUSDT');
  assert.equal(s.period, '1');
  assert.equal(s.interval, '1m');
  assert.equal(s.source, 'local');
  assert.equal(s.lastPrice, 199);
  assert.equal(s.barTime, 5940);
  assert.deepEqual(s.last20, bars.slice(-20));
  assert.equal(s.support, 119);
  assert.equal(s.resistance, 200);
  const flow = { oi: Array(19).fill(10).concat(15), cvd: Array(19).fill(18).concat(-4) };
  const details = chartDetails(s, [], flow);
  assert.equal(details.oiChangePct, 50);
  assert.equal(details.cvdDelta, -22);
  assert.equal(chartDetails(s, [], {oi:[10,15]}).oiChangePct, undefined);
  assert.equal(captureChart({...ctx,bars:[]}, true), undefined);
  assert.equal(captureChart({...ctx,bars:bars.slice(0,8)}, true).support, undefined);
});

test('draw-only commands report exact anchors and keep request-time prices through a new tick', () => {
  const plan = parseChart('画支撑压力和多头盈亏比');
  const s = captureChart(ctx, !!plan.analyze);
  const tick = [...bars, { ...bars.at(-1), time:6000, close:210, high:212 }];
  const drawings = plan.draws.flatMap(action =>
    generateDrawings({action, id:1, snapshotBars:bars.slice(-80)}, tick));
  const details = chartDetails(s, drawings);
  assert.equal(details.analyze, false);
  assert.deepEqual(details.drawn, ['support','resistance','longPos']);
  assert.equal(drawings[0].anchors[0].price, s.support);
  assert.equal(drawings[1].anchors[0].price, s.resistance);
  assert.equal(details.position.entry, 199);
  assert.equal(details.position.stop, drawings[2].anchors[2].price);
  assert.equal(details.position.target, drawings[2].anchors[1].price);
  assert.deepEqual(generateDrawings({id:2,action:'levels',snapshotBars:bars}, bars.slice(0,-1)), []);
});

test('marking preserves precise long, short and single prices, deduplicates and rejects invalid anchors', () => {
  const s = captureChart(ctx, true);
  for (const mark of [180.123456789,
    {entry:201.1,stop:204.2,target:197.1},
    {entry:0.00000021,stop:0.00000012,target:0.00000033}]) {
    const cmd = chartMark(ctx, s, mark);
    const drawn = generateDrawings(cmd, bars);
    const expected = typeof mark === 'number' ? [mark] : [mark.entry, mark.target, mark.stop];
    assert.deepEqual(drawn[0].anchors.map(a => a.price), expected);
    assert.equal(mergeDrawings(drawn, generateDrawings({...cmd,id:2}, bars)), drawn);
  }
  for (const mark of [0,-1,NaN,Infinity,{entry:1,stop:0,target:2},{entry:1,stop:1,target:2},
    {entry:1,stop:3,target:2},{entry:Infinity,stop:1,target:3}]) {
    assert.equal(chartMark(ctx, s, mark), undefined);
  }
});

test('matching uses stable symbol ids and rejects different workspaces, periods, replay mode and replay cursor', () => {
  const s = captureChart(ctx,true);
  assert.equal(sameChart({...ctx, workspace:{...workspace,asset:{...workspace.asset}}}, s),true);
  for (const change of [{id:'desk2'}, {asset:{id:'BTCUSDT'}}, {period:'5'}]) {
    const other = {...ctx,workspace:{...workspace,...change}};
    assert.equal(chartMark(other,s,180), undefined);
    assert.equal(checkPrice(other,s), undefined);
  }
  const replay = {...ctx,replay:true};
  const replaySnapshot = captureChart(replay,true);
  assert.equal(chartMark(replay,s,180), undefined);
  assert.equal(chartMark(replay,replaySnapshot,180).price, 180);
  assert.equal(chartMark({...replay,bars:bars.slice(0,-1)},replaySnapshot,180), undefined);
  assert.equal(checkPrice(replay,replaySnapshot), undefined);
});

test('rechecking reads only an available live close without changing the captured price', () => {
  const s = captureChart(ctx,true);
  const next = {...ctx, bars:[...bars,{...bars.at(-1),time:6000,close:200}]};
  for (const liveEvent of ['snapshot','update']) {
    assert.equal(checkPrice({...next,liveEvent},s), 200);
  }
  for (const liveEvent of ['loading','unavailable','stale']) {
    assert.equal(checkPrice({...next,liveEvent},s), undefined);
  }
  assert.equal(s.lastPrice, 199);
});
