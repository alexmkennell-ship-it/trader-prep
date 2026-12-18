import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyRegime,ruleFor,revision5Strategies} from './futures-rules.mjs';
import {compareFutures,futuresReplay,syntheticFutures} from './futures-replay.mjs';
import {campaignPlan,completeSession,reportRun,modelRevision,sweepReserve} from './futures-campaign.mjs';
import {requestSpec} from './futures.mjs';

const now=Date.parse('2026-12-17T23:00:00Z');
const plan={product:'MES',count:5,endDate:'2026-12-14'};
function sample(seed){
 let x=seed,close=28000;
 const rnd=()=>((x=(Math.imul(x,1664525)+1013904223)>>>0)/2**32);
 const base=syntheticFutures();
 return {...base,bars:base.bars.map((b,i)=>{
  const open=close,drift=Math.floor(i/30)%2===0?1:-1;
  close=open+drift+Math.floor(rnd()*11)-5;
  return {...b,open:open/4,close:close/4,high:(Math.max(open,close)+1+Math.floor(rnd()*4))/4,low:(Math.min(open,close)-1-Math.floor(rnd()*4))/4,volume:1+Math.floor(rnd()*20)};
 })};
}
test('regime classifier uses only prior and current closed bars; no trade on warmup, gap, chop or volatility spike',()=>{
 const trend=Array.from({length:45},(_,i)=>({open:100+i,close:101+i,high:102+i,low:99+i,volume:1}));
 assert.equal(classifyRegime(trend,29).kind,'warmup');
 const c=classifyRegime(trend,30);assert.equal(c.kind,'trend');assert.equal(c.strategy,'adaptive');assert.equal(c.direction,1);
 assert.deepEqual(c,classifyRegime(trend.slice(0,31),30));
 const gap=trend.map((b,i)=>i===20?{...b,synthetic:true}:b);assert.equal(classifyRegime(gap,30).kind,'warmup');
 const chop=trend.map((b,i)=>({open:100,close:100+i%2,high:102,low:99,volume:1}));assert.equal(classifyRegime(chop,30).kind,'unclear');
 const spike=trend.map((b,i)=>i>20?{...b,high:b.high+25,low:b.low-25}:b);assert.equal(classifyRegime(spike,30).kind,'volatility');
 for(const seed of [16,220]){
  const bars=sample(seed).bars.map(b=>({...b,open:b.open*4,close:b.close*4,high:b.high*4,low:b.low*4}));
  for(let i=0;i<bars.length;i++){
   const prefix=bars.slice(0,i+1),route=classifyRegime(bars,i);
   assert.deepEqual(route,classifyRegime(prefix,i));
   assert.deepEqual(ruleFor('regime',bars)(i),ruleFor('regime',prefix)(i));
   const signal=ruleFor('regime',bars)(i);
   if(signal){const {route,...order}=signal;assert.deepEqual(order,ruleFor(route.strategy,prefix)(i));assert.equal(order.side,route.direction)}
  }
 }
});
test('both routed strategies can enter, record the causal route, and share one position and trade cap',()=>{
 for(const [seed,strategy] of [[16,'vwapBounce'],[220,'adaptive']]){
  const input=sample(seed),r=futuresReplay(input,{strategyId:'regime',capital:1000,tickSettings:{maxTrades:1}});
  assert.equal(r.trades.length,1);assert.equal(r.trades[0].route.strategy,strategy);
  const entry=r.trades[0],signal=r.decisions.find(d=>d.action==='signal after close');
  assert.equal(Date.parse(entry.entryTime)-Date.parse(signal.time),60000);
  assert.equal(r.diagnostics.signals,1);
  assert.deepEqual(entry.route,signal.route);
  assert.equal(entry.pnl,r.netPnl);
  const reserve=futuresReplay(input,{strategyId:'regimeReserve',capital:1000,tickSettings:{maxTrades:1}});
  assert.deepEqual(reserve.trades,r.trades);
 }
 const blocked=futuresReplay(sample(16),{strategyId:'regime',capital:250});
 assert.equal(blocked.trades.length,0);assert.equal(blocked.capitalBlockedAtStart,true);
});
test('reserve only sweeps excess, does not spend protected cash, and carries balances through phase split',()=>{
 assert.deepEqual(sweepReserve(960,60,1000),{workingCapital:960,protectedReserve:60,transfer:0});
 assert.deepEqual(sweepReserve(1030,60,1000),{workingCapital:1000,protectedReserve:90,transfer:30});
 const r={...campaignPlan({...plan,capital:275},now),modelRevision,id:'test'};
 for(const [i,seed] of [16,220,16,16,16].entries()){
  r.sessions[i].state='reserved';completeSession(r,i,sample(seed),.001,0);
 }
 const report=reportRun(r),reserve=report.portfolios.find(p=>p.id==='regimeReserve'),normal=report.portfolios.find(p=>p.id==='regime');
 assert.equal(reserve.overall.daily[0].reserveTransfer,26.75);
 assert.equal(reserve.overall.daily[0].workingCapital,275);
 assert.equal(reserve.overall.daily[1].workingCapital,249.25);
 assert.equal(reserve.overall.daily[1].protectedReserve,26.75);
 assert.equal(reserve.overall.daily[2].capitalBlocked,true);
 assert.equal(reserve.overall.daily[2].trades,0);
 assert.equal(normal.overall.daily[2].trades,1);
 assert.equal(reserve.overall.workingCapital,249.25);
 assert.equal(reserve.overall.protectedReserve,26.75);
 assert.equal(reserve.overall.end,276);
 assert.equal(reserve.overall.netPnl,1);
 assert.equal(reserve.overall.trades,2);
 assert.equal(reserve.overall.capitalBlockedAtEnd,true);
 assert.equal(reserve.validation.start,reserve.research.end);
 assert.equal(reserve.validation.startingReserve,reserve.research.protectedReserve);
 assert.equal(reserve.validation.workingCapital,249.25);
 assert.equal(reserve.validation.netPnl,0);
 assert.equal(reserve.overall.daily[0].routes[0].route.strategy,'vwapBounce');
 assert.ok(!JSON.stringify(report).includes('"bars"'));
 assert.ok(reserve.overall.daily.every(d=>d.end===d.workingCapital+d.protectedReserve));
});
test('three immutable, DST-correct Central windows stay inside provider validation; unsafe windows are refused',()=>{
 for(const [window,summer,winter] of [['open','13:30','14:30'],['midday','16:00','17:00'],['afternoon','18:00','19:00']]){
  const a=campaignPlan({...plan,window,endDate:'2026-08-10'},now),b=campaignPlan({...plan,window},now);
  assert.equal(a.sessions.at(-1).start.slice(11,16),summer);assert.equal(b.sessions.at(-1).start.slice(11,16),winter);
  for(const s of [...a.sessions,...b.sessions]){
   assert.equal(Date.parse(s.end)-Date.parse(s.start),120*60000);
   assert.doesNotThrow(()=>requestSpec({product:'MES',start:s.start,end:s.end},now));
  }
 }
 assert.throws(()=>campaignPlan({...plan,window:'london'},now),/supported Central/);
 assert.throws(()=>campaignPlan({...plan,window:'__proto__'},now),/supported Central/);
});
test('revision 5 reports retain eight benchmarks and Preset A defaults, without fabricating V76 results',()=>{
 const r={...campaignPlan(plan,now),modelRevision:'v75-model1-r5',id:'legacy'};
 delete r.tickSettings;delete r.window;
 const result=reportRun(r);
 assert.equal(result.editable,false);assert.equal(result.tickSettings.atrMin,12);
 assert.equal(result.window,'open');
 assert.deepEqual(result.portfolios.map(p=>p.id),revision5Strategies.map(p=>p.id));
 assert.equal(result.portfolios.length,8);
 assert.equal(compareFutures(sample(16)).portfolios.length,12);
});
