import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareFutures,futuresReplay,syntheticFutures} from './futures-replay.mjs';
import {ruleFor,strategies} from './futures-rules.mjs';
import {requestSpec} from './futures.mjs';
test('six independent portfolios reconcile, respect the common assumptions and keep the original SMA result',()=>{
 for(const product of ['MES','MNQ','MYM','M2K']){
  const x=syntheticFutures(product),copy=structuredClone(x),c=compareFutures(x);
  assert.deepEqual(x,copy);assert.equal(c.portfolios.length,6);
  const baseline=futuresReplay(x);
  assert.equal(c.portfolios[0].netPnl,baseline.netPnl);
  for(const r of c.portfolios){
   assert.equal(r.capital,500);assert.equal(r.assumedMargin,250);assert.ok(r.trades.length<=3);
   assert.ok(Math.abs(r.netPnl-r.trades.reduce((s,t)=>s+t.pnl,0))<1e-8);
   assert.equal(r.fees,2*r.trades.length);
   assert.ok(r.trades.every(t=>t.maxAdverseDollars>=Math.max(0,-t.pnl)));
   assert.equal(r.equity.length,x.bars.length);
  }
 }
});
test('every alternative signal is causal and adaptive risk is bounded',()=>{
 const bars=syntheticFutures().bars.map(b=>({...b,open:b.open*4,high:b.high*4,low:b.low*4,close:b.close*4}));
 for(const {id} of strategies){
  const rule=ruleFor(id,bars);
  for(let i=0;i<bars.length;i++){
   const s=rule(i);assert.deepEqual(s,ruleFor(id,bars.slice(0,i+1))(i));
   if(s){assert.ok([1,-1].includes(s.side));assert.ok(s.stopTicks>=8&&s.stopTicks<=24);assert.equal(s.targetTicks,2*s.stopTicks)}
  }
 }
});
test('reject routine closures and handle Central daylight saving time',()=>{
 const check=(start,end)=>requestSpec({product:'MES',start,end},Date.parse('2026-12-17T23:00:00Z'));
 assert.doesNotThrow(()=>check('2026-12-14T14:30:00.000Z','2026-12-14T16:30:00.000Z'));
 assert.doesNotThrow(()=>check('2026-07-06T13:30:00.000Z','2026-07-06T15:30:00.000Z'));
 assert.throws(()=>check('2026-07-06T12:30:00.000Z','2026-07-06T14:30:00.000Z'),/weekday/);
 assert.throws(()=>check('2026-12-13T14:30:00.000Z','2026-12-13T16:30:00.000Z'),/weekday/);
 assert.throws(()=>check('2026-12-14T20:30:00.000Z','2026-12-14T22:30:00.000Z'),/weekday/);
});

test('VWAP bounce retests the prior known level, rejects crossover-only candles, and mirrors shorts',()=>{
 const bars=Array.from({length:20},(_,i)=>({open:100+i,high:101+i,low:99+i,close:100+i,volume:100}));
 bars.push({open:112,high:117,low:109,close:116,volume:100});
 assert.deepEqual(ruleFor('vwapBounce',bars)(20),{side:1,stopTicks:12,targetTicks:24});
 const mirrored=bars.map(b=>({...b,open:300-b.open,close:300-b.close,high:300-b.low,low:300-b.high}));
 assert.deepEqual(ruleFor('vwapBounce',mirrored)(20),{side:-1,stopTicks:12,targetTicks:24});
 assert.equal(ruleFor('vwapBounce',bars.map((b,i)=>i===20?{...b,low:112}:b))(20),null);
 assert.equal(ruleFor('vwapBounce',bars.map((b,i)=>i===20?{...b,low:100}:b))(20),null);
 assert.equal(ruleFor('vwapBounce',bars.map((b,i)=>i===18?{...b,synthetic:true}:b))(20),null);
 assert.throws(()=>ruleFor('breakout',bars),/Unsupported/);
 assert.ok(compareFutures(syntheticFutures()).portfolios.some(p=>p.id==='vwapBounce'));
 assert.ok(!compareFutures(syntheticFutures()).portfolios.some(p=>p.id==='breakout'));
});
