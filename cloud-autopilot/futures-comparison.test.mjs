import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareFutures,futuresReplay,syntheticFutures} from './futures-replay.mjs';
import {ruleFor,strategies} from './futures-rules.mjs';
import {requestSpec} from './futures.mjs';
test('twelve independent portfolios reconcile, respect the common assumptions and keep the original SMA result',()=>{
 for(const product of ['MES','MNQ','MYM','M2K']){
  const x=syntheticFutures(product),copy=structuredClone(x),c=compareFutures(x);
  assert.deepEqual(x,copy);assert.equal(c.portfolios.length,12);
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
   const context={tickValue:1.25,commission:1,slipTicks:1,remainingRisk:50};const s=rule(i,context);assert.deepEqual(s,ruleFor(id,bars.slice(0,i+1))(i,context));
   if(s){const source=s.route?.strategy??id;assert.ok([1,-1].includes(s.side));assert.ok(s.stopTicks>=(source==='crt'?1:8)&&s.stopTicks<=(source==='adaptive'?32:24));if(source==='crt')assert.ok(s.targetTicks>=s.stopTicks);else assert.equal(s.targetTicks,2*s.stopTicks)}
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

test('relaxed bounce widens only the retest; strict baseline remains unchanged',()=>{
 const bars=Array.from({length:20},(_,i)=>({open:100+i,high:101+i,low:99+i,close:100+i,volume:100}));
 bars.push({open:112,high:117,low:113,close:116,volume:100});bars[20].open=114;
 const d={};assert.equal(ruleFor('vwapBounce',bars,d)(20),null);assert.equal(d.retestRejected,1);
 assert.deepEqual(ruleFor('vwapBounceRelaxed',bars)(20),{side:1,stopTicks:12,targetTicks:24});
});
test('CRT uses completed 15 minute reference and rejects double sweeps',()=>{
 const bars=Array.from({length:16},()=>({open:110,high:120,low:100,close:110,volume:100}));
 bars.push({open:100,high:105,low:98,close:104,volume:100});
 assert.deepEqual(ruleFor('crt',bars)(16),{side:1,stopTicks:7,targetTicks:16,stopLevel:97,targetLevel:120});
 assert.equal(ruleFor('crt',bars.map((b,i)=>i===16?{...b,high:121}:b))(16),null);
 const mirror=bars.map(b=>({...b,open:300-b.open,close:300-b.close,high:300-b.low,low:300-b.high}));
 assert.deepEqual(ruleFor('crt',mirror)(16),{side:-1,stopTicks:7,targetTicks:16,stopLevel:203,targetLevel:180});
});
test('configurable capital is independent and margin blocking is explicit',()=>{
 const blocked=compareFutures(syntheticFutures(),250);
 assert.equal(blocked.portfolios.length,12);
 for(const p of blocked.portfolios){assert.equal(p.capital,250);assert.equal(p.trades.length,0);assert.equal(p.capitalBlockedAtStart,true)}
 const funded=compareFutures(syntheticFutures(),1000);
 for(const p of funded.portfolios)assert.equal(p.capital,1000);
});

test('custom ticks apply to fixed and adaptive exits; invalid ranges fail',()=>{
 const input=syntheticFutures();
 const baseline=compareFutures(input);
 assert.deepEqual(compareFutures(input,500,{fixedStop:12,fixedTarget:24,atrMin:12,atrMax:32,atrMultiplier:2,atrRewardRatio:2,crtMaxStop:24,crtMaxTarget:0}),baseline);
 const custom=compareFutures(input,1000,{fixedStop:20,fixedTarget:40,atrMin:16,atrMax:16,atrRewardRatio:1.5});
 for(const p of custom.portfolios.filter(x=>!['crt','adaptive','regime','regimeReserve','signalFirst','signalFirstReserve'].includes(x.id)))assert.ok(p.trades.every(t=>t.stopTicks===20&&t.targetTicks===40));
 const atr=custom.portfolios.find(p=>p.id==='adaptive');assert.ok(atr.trades.length>0);assert.ok(atr.trades.every(t=>t.stopTicks===16&&t.targetTicks===24));
 assert.throws(()=>compareFutures(input,500,{atrMin:25,atrMax:12}),/ATR settings/);
 assert.throws(()=>compareFutures(input,500,{fixedStop:0}),/tick limit/);
});

test('per-session trade and loss limits are enforced; excursions include realized extremes',()=>{
 const input=syntheticFutures();
 for(const p of compareFutures(input,1000,{maxTrades:1,maxDailyLoss:20}).portfolios){
  assert.ok(p.trades.length<=1);assert.equal(p.settings.maxDailyLoss,20);assert.equal(p.settings.maxTrades,1);
  for(const t of p.trades){assert.ok(t.maxAdverseDollars>=Math.max(0,-t.pnl));assert.ok(t.maxFavorableDollars>=Math.max(0,t.pnl))}
 }
 assert.throws(()=>compareFutures(input,1000,{maxTrades:0}),/limit/);
});
