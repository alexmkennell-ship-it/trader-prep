import test from 'node:test';
import assert from 'node:assert/strict';
import {campaignPlan,completeSession,reportRun,modelRevision,selectExpectancy,resetStrategies,expectancyPolicies} from './futures-campaign.mjs';
import {revision5Strategies} from './futures-rules.mjs';
import {syntheticFutures,compareFutures,futuresReplay} from './futures-replay.mjs';
const plan={product:'MES',count:75,endDate:'2026-12-14',capital:1000};
const now=Date.parse('2026-12-17T23:00:00Z');
const training=(id,pnl=10,trades=1)=>revision5Strategies.map(x=>({id:x.id,pnl:x.id===id?pnl:-5,trades:x.id===id?trades:3}));
test('walk-forward policy abstains during warmup and thin or nonpositive evidence, uses only last 30 completed prior sessions',()=>{
 const sessions=Array.from({length:40},()=>({state:'done',shadow:training('vwapBounce')}));
 assert.equal(selectExpectancy(sessions,19).reason,'warmup');
 const x=selectExpectancy(sessions,20);
 assert.deepEqual(x,{strategy:'vwapBounce',trades:20,net:200,mean:10,se:0,score:10,reason:'selected',priorSessions:20,eligible:1});
 sessions[20].shadow=training('crt',5000,20);sessions[39].shadow=training('crt',5000,20);
 assert.deepEqual(selectExpectancy(sessions,20),x);
 const thin=Array.from({length:20},()=>({state:'done',shadow:training('vwapBounce',10,0)}));
 assert.equal(selectExpectancy(thin,20).reason,'no positive evidence');
 const losing=Array.from({length:20},()=>({state:'done',shadow:training('crt',-1,1)}));
 assert.equal(selectExpectancy(losing,20).strategy,null);
 const old=Array.from({length:40},(_,i)=>({state:'done',shadow:training(i<10?'crt':'adaptive')}));
 assert.equal(selectExpectancy(old,40).strategy,'adaptive');
 old[10].state='excluded';assert.equal(selectExpectancy(old,40).priorSessions,30);
 const tie=Array.from({length:20},()=>({state:'done',shadow:revision5Strategies.map(x=>({id:x.id,pnl:1,trades:1}))}));
 assert.equal(selectExpectancy(tie,20).strategy,'sma');
 // High variance positive mean does not pass the one-standard-error hurdle.
 const variance=Array.from({length:20},(_,i)=>({state:'done',shadow:training('crt',i===0?200:-10,1)}));
 assert.equal(selectExpectancy(variance,20).strategy,null);
});
test('daily-reset results reconcile with independent replays; original twelve carried results unchanged; revision 7 readable',()=>{
 const r={...campaignPlan(plan,now),modelRevision,id:'test'};
 const bars=syntheticFutures();
 const baseline=compareFutures(bars,1000,r.tickSettings);
 for(let i=0;i<65;i++){
  const decisions=Object.fromEntries(Object.keys(expectancyPolicies).map(id=>[id,selectExpectancy(r.sessions,i,id)]));
  const decision=decisions.expectancy;
  r.sessions[i].state='reserved';completeSession(r,i,bars,.001,0);
  const day=r.sessions[i];assert.deepEqual(day.walkForward,decisions);
  for(const x of baseline.portfolios.filter(x=>!x.id.endsWith('Reserve'))){
   const s=day.shadow.find(q=>q.id===x.id);
   assert.equal(s.pnl,x.netPnl);assert.equal(s.trades,x.trades.length);
   assert.equal(s.drawdown,x.maxDrawdown);
  }
  const a=day.results.find(x=>x.id==='expectancy'),b=day.results.find(x=>x.id==='expectancyReserve');
  if(decision.strategy){
   const expected=futuresReplay(bars,{strategyId:decision.strategy,capital:a.start,tickSettings:r.tickSettings});
   assert.equal(a.pnl,expected.netPnl);assert.deepEqual(a.pnls,expected.trades.map(t=>t.pnl));
   assert.equal(day.shadow.find(x=>x.id==='expectancy').pnl,baseline.portfolios.find(x=>x.id===decision.strategy).netPnl);
  }else{assert.equal(a.pnl,0);assert.equal(a.pnls.length,0);assert.equal(b.pnls.length,0)}
  assert.equal(b.end,b.workingEnd+b.reserveEnd);assert.ok(b.reserveEnd>=b.reserveStart);
  for(const [id,d] of Object.entries(decisions)){
   const carried=day.results.find(x=>x.id===id),shadow=day.shadow.find(x=>x.id===id);
   const expected=d.strategy?futuresReplay(bars,{strategyId:d.strategy,capital:carried.start,tickSettings:r.tickSettings}):null;
   assert.equal(carried.pnl,expected?.netPnl??0);
   assert.deepEqual(carried.pnls,expected?.trades.map(t=>t.pnl)??[]);
   assert.equal(shadow.pnl,d.strategy?baseline.portfolios.find(x=>x.id===d.strategy).netPnl:0);
   assert.ok(carried.routes.every(t=>t.route.policy===id&&t.route.strategy===d.strategy));
  }
  const idle=day.results.find(x=>x.id==='noTrade');
  assert.equal(idle.start,1000);assert.equal(idle.end,1000);assert.equal(idle.pnl,0);assert.equal(idle.fees,0);assert.deepEqual(idle.pnls,[]);
 }
 const report=reportRun(r);
 assert.equal(report.dailyReset.length,15);assert.equal(report.portfolios.length,18);
 for(const p of report.dailyReset){
  assert.equal(p.overall.sessions,65);assert.equal(p.overall.netPnl,p.overall.daily.reduce((a,x)=>a+x.pnl,0));
  assert.equal(p.overall.trades,p.overall.daily.reduce((a,x)=>a+x.trades,0));
  assert.equal(p.overall.netPnl,p.research.netPnl+p.validation.netPnl);
 }
 for(const p of report.portfolios.slice(0,12)){
  let capital=1000,reserve=0;
  for(const day of r.sessions.filter(s=>s.state==='done')){
   const x=day.results.find(x=>x.id===p.id),working=capital-reserve;
   const result=working>0?futuresReplay(bars,{strategyId:p.id,capital:working,tickSettings:r.tickSettings}):null;
   assert.equal(x.pnl,result?.netPnl??0);assert.equal(x.end,(result?.endingEquity??working)+reserve);
   capital=x.end;if(p.id.endsWith('Reserve'))reserve=x.reserveEnd;
  }
 }
 const legacy=structuredClone(r);legacy.modelRevision='v76-model1-r7';
 for(const s of legacy.sessions){delete s.shadow;delete s.walkForward;if(s.results)s.results=s.results.slice(0,12)}
 const old=reportRun(legacy);assert.equal(old.editable,false);assert.equal(old.dailyReset,undefined);assert.deepEqual(old.portfolios,report.portfolios.slice(0,12));
 assert.throws(()=>completeSession(legacy,65,bars,0,0),/changed/);
});
test('independent metrics continue on margin-blocked carried portfolios; no reserve duplication',()=>{
 const r={...campaignPlan({...plan,count:50,capital:251},now),modelRevision,id:'test'};
 // Fixed noisy fixture produces losses at the $251 entry threshold.
 let seed=12345,last=28000;
 const rng=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/2**32);
 const bars=syntheticFutures();
 for(const b of bars.bars){const o=last;last+=Math.floor(rng()*17)-8;Object.assign(b,{open:o/4,close:last/4,high:(Math.max(o,last)+3)/4,low:(Math.min(o,last)-3)/4,volume:100})}
 for(let i=0;i<50;i++){r.sessions[i].state='reserved';completeSession(r,i,bars,.001,0)}
 const report=reportRun(r);
 assert.ok(report.portfolios.some(p=>p.overall.capitalBlockedSessions>0&&report.dailyReset.find(x=>x.id===p.id)?.overall.trades>p.overall.trades));
 assert.ok(resetStrategies.every(x=>!x.id.endsWith('Reserve')));
 assert.ok(report.dailyReset.every(p=>p.overall.sessions===50));
});

test('parallel fixed SE policies abstain at their distinct thresholds and long policy uses 50–60 completed prior days',()=>{
 assert.deepEqual(expectancyPolicies,{expectancy:{lookback:30,minSessions:20,minTrades:20,sePenalty:1},expectancyConservative:{lookback:30,minSessions:20,minTrades:20,sePenalty:2},expectancyStrict:{lookback:30,minSessions:20,minTrades:20,sePenalty:2.5},expectancyLong:{lookback:60,minSessions:50,minTrades:20,sePenalty:2}});
 const alternating=mean=>Array.from({length:75},(_,i)=>({state:'done',shadow:training('vwapBounce',mean+(i%2?8:-8))}));
 for(const [mean,expected] of [[3,[true,false,false]],[4,[true,true,false]],[5,[true,true,true]]]){
  const sessions=alternating(mean);
  assert.deepEqual(Object.keys(expectancyPolicies).slice(0,3).map(id=>!!selectExpectancy(sessions,20,id).strategy),expected);
 }
 const sessions=alternating(5);
 assert.equal(selectExpectancy(sessions,49,'expectancyLong').reason,'warmup');
 assert.equal(selectExpectancy(sessions,50,'expectancyLong').strategy,'vwapBounce');
 assert.equal(selectExpectancy(sessions,75,'expectancyLong').priorSessions,60);
 sessions[10].state='excluded';assert.equal(selectExpectancy(sessions,50,'expectancyLong').reason,'warmup');
 assert.equal(selectExpectancy(sessions,51,'expectancyLong').priorSessions,50);
 const before=Object.fromEntries(Object.keys(expectancyPolicies).map(id=>[id,selectExpectancy(sessions,60,id)]));
 for(let i=60;i<sessions.length;i++)sessions[i].shadow=training('crt',1e6,100);
 for(const id of Object.keys(expectancyPolicies))assert.deepEqual(selectExpectancy(sessions,60,id),before[id]);
 const longer=Array.from({length:60},(_,i)=>({state:'done',shadow:revision5Strategies.map(x=>({id:x.id,pnl:x.id==='sma'?(i<30?50:-2):x.id==='ema'?(i<30?-100:5):-5,trades:2}))}));
 assert.equal(selectExpectancy(longer,60,'expectancyConservative').strategy,'ema');
 assert.equal(selectExpectancy(longer,60,'expectancyLong').strategy,'sma');
});
test('benchmark remains flat even when starting cash is below modeled entry threshold',()=>{
 const r={...campaignPlan({...plan,count:5,capital:250},now),modelRevision,id:'test'};
 r.sessions[0].state='reserved';completeSession(r,0,syntheticFutures(),0,0);
 const p=reportRun(r).portfolios.find(x=>x.id==='noTrade').overall;
 assert.deepEqual([p.start,p.end,p.netPnl,p.trades,p.fees,p.maxDrawdown,p.capitalBlockedSessions,p.capitalBlockedAtEnd],[250,250,0,0,0,0,0,false]);
 assert.equal(p.daily[0].capitalBlocked,false);
});
