import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshot,quantity} from './depthHistory.ts';

const rows=(bid=0,ask=0)=>[
  ...[95,96,97,98].map(price=>({price,buy:1,sell:0})),
  ...[102,103,104,105].map(price=>({price,buy:0,sell:1})),
  ...(bid?[{price:99,buy:bid,sell:0}]:[]),
  ...(ask?[{price:101,sell:ask,buy:0}]:[]),
];
const baseline=snapshot(1000,rows(),undefined,[]);
const wall=snapshot(16000,rows(12,8),baseline,[]);
const trade={price:99,time:20000,qty:4,isBuyerMaker:true};
test('first frame is a baseline, additions sorted by size and share follows quantities',()=>{
  assert.deepEqual(baseline.changes,[]);
  assert.deepEqual(wall.changes.map(e=>[e.price,e.kind]),[[99,'大单出现'],[101,'大单出现']]);
  assert.equal(wall.share,16/28);
  assert.equal(snapshot(31000,rows(18,8),wall,[]).changes[0].kind,'大单加挂');
  assert.deepEqual(snapshot(31000,rows(10,8),wall,[]).changes,[]);
});
test('matching taker side and time window distinguish prints from possible cancellations',()=>{
  const next=snapshot(31000,rows(),wall,[trade,{...trade,time:16000},{...trade,time:32000},
    {...trade,price:101}]);
  assert.deepEqual(next.changes.map(e=>[e.kind,e.matched]),[['伴随成交',4],['疑似撤单',0]]);
  assert.equal(snapshot(31000,rows(12),wall,[{...trade,price:101,isBuyerMaker:false}]).changes[0].kind,'伴随成交');
});
test('no trade coverage, missing snapshots and book boundary shifts never imply cancellation',()=>{
  assert.equal(snapshot(31000,rows(),wall,[]).changes[0].kind,'挂量减少');
  assert.deepEqual(snapshot(46000,rows(),wall,[trade]).changes,[]);
  const shifted=snapshot(31000,rows().map(r=>r.buy?{...r,price:r.price+5}:r),wall,[trade]);
  assert.equal(quantity(shifted,'buy',99),undefined);
  assert.equal(shifted.changes.some(e=>e.price===99),false);
});
