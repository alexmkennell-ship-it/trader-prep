// All generated inputs remain source: synthetic. This module holds no token,
// storage, network call, historical data, broker, or research campaign access.
const {futuresReplay}=m3,{defaultTickSettings}=m2,{grammar,normalizeHypothesis,tradingRisk,signalV2}=m1;
const revision='practice-1 / replay-77.2';
const scenarios=Object.freeze({
 random:'Random walk (no planted timing edge)',
 up:'One-way upward drift (direction, not skill)',
 down:'One-way downward drift (direction, not skill)',
 range:'Mean-reverting range',
 chop:'Alternating direction and volatility',
 shock:'Volatility jump halfway through session',
 quiet:'Low volatility',
 breakout:'Planted volume-backed breakout (artificial edge)',
});
const exits=['bracket','trail','breakEven','time'];
const modelRisk={MES:43.25,MNQ:18.5};
function rng(seed){let s=seed|0;return()=>{s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function createInput(product,condition,seed,index){
 const r=rng((seed^Math.imul(index+1,0x9e3779b9))|0),normal=()=>Math.sqrt(-2*Math.log(1-r()))*Math.cos(2*Math.PI*r());
 const base=(product==='MES'?7000:25000)*4,vol=product==='MES'?14:50,s=1+(.4*r()-.2),at=25+Math.floor(r()*50),side=r()<.5?1:-1;
 let p=base;const bars=[],time=Date.UTC(2000,0,3,14,30);
 for(let i=0;i<120;i++){
  const o=Math.round(p);let hi=o,lo=o,v=vol*s,drift=0,volume=0;
  if(condition==='up')drift=.12*v;
  if(condition==='down')drift=-.12*v;
  if(condition==='range')drift=.17*(base-p);
  if(condition==='chop'){drift=(Math.floor(i/12)%2?1:-1)*side*.23*v;v*=Math.floor(i/15)%2?1.4:.65}
  if(condition==='shock')v*=i<60?.65:2.0;
  if(condition==='quiet')v*=.35;
  if(condition==='breakout'&&i>=at&&i<at+30){drift=side*v*(i===at?2.2:.45);if(i===at)volume=1000}
  for(let k=0;k<10;k++){p+=normal()*v/Math.sqrt(10)+drift/10;hi=Math.max(hi,Math.round(p));lo=Math.min(lo,Math.round(p))}
  bars.push({time:new Date(time+i*60000).toISOString(),instrumentId:1,open:o/4,high:hi/4,low:lo/4,close:Math.round(p)/4,volume:Math.max(1,Math.round((800+400*r())*v/vol+volume))});
 }
 return {source:'synthetic',product,missingEdges:0,bars};
}
function normalize(options){
 const {product,scenario,seed,sessions,configuration}=options;
 if(!Object.hasOwn(modelRisk,product)||scenario!=='mixed'&&!Object.hasOwn(scenarios,scenario)||!Number.isInteger(seed)||seed<0||seed>2147483647||![100,300,1000].includes(sessions))throw Error('Choose a market, scenario, session count and whole-number seed.');
 const h=normalizeHypothesis({...configuration,exit:'bracket'});
 return {product,scenario,seed,sessions,configuration:h};
}
function replay(input,h,stress=false,schedule){
 return futuresReplay(input,{capital:500,fast:1,slow:2,slipTicks:stress?2:1,tickSettings:{...defaultTickSettings,maxDailyLoss:50,maxTrades:3},strategyId:'directorV2',research:{direction:h.direction,period:h.period,range:30,hypothesis:h,maxTradeRisk:modelRisk[input.product],...(schedule?{schedule}:{})}});
}
function signals(input,h){
 const b=input.bars.map(x=>({...x,open:x.open*4,high:x.high*4,low:x.low*4,close:x.close*4})),out=[];
 for(let i=2;i<b.length-1;i++){
  if(h.period==='early'&&i>=60||h.period==='late'&&i<60)continue;
  const side=signalV2(b,i,h);if(side&&(h.direction==='both'||side===(h.direction==='long'?1:-1)))out.push({i,side});
 }
 return out;
}
const blank=()=>({pnl:0,trades:0,wins:0,fees:0,stress:0,random:0,randomTrades:0,halves:[0,0],stressHalves:[0,0],riskRejected:0,overshoots:0,stressOvershoots:0,drawdown:0,peak:0,conditions:{},exitReasons:{}});
function accumulate(m,r,stress,control,half,condition){
 m.pnl+=r.netPnl;m.trades+=r.trades.length;m.wins+=r.trades.filter(t=>t.pnl>0).length;m.fees+=r.fees;
 m.stress+=stress.netPnl;m.random+=control.netPnl;m.randomTrades+=control.trades.length;
 m.halves[half]+=r.netPnl;m.stressHalves[half]+=stress.netPnl;
 m.riskRejected+=r.diagnostics.discoveryRiskRejected??0;
 m.overshoots+=Number(r.minEquity<450||r.netPnl< -50);m.stressOvershoots+=Number(stress.minEquity<450||stress.netPnl< -50);
 m.peak=Math.max(m.peak,m.pnl);m.drawdown=Math.max(m.drawdown,m.peak-m.pnl);
 for(const t of r.trades)m.exitReasons[t.reason]=(m.exitReasons[t.reason]??0)+1;
 const x=m.conditions[condition]??={sessions:0,pnl:0,trades:0,stress:0,random:0};
 x.sessions++;x.pnl+=r.netPnl;x.trades+=r.trades.length;x.stress+=stress.netPnl;x.random+=control.netPnl;
}
// Chunked, cancellable synchronous steps. The caller yields to browser UI
// between slices. No timer, provider call or real data needed to advance.
function experiment(options){
 const o=normalize(options),types=Object.keys(scenarios),results=Object.fromEntries(exits.map(x=>[x,blank()]));
 const condition=i=>o.scenario==='mixed'?types[i%types.length]:o.scenario;
 const session=i=>createInput(o.product,condition(i),o.seed,i);
 // Non-zero cyclic offset, fixed before any result, donor schedule from a
 // different generated day. No count conditioning and no p-value claim.
 const shift=1+Math.floor(rng(o.seed^0x3fa12d)()*(o.sessions-1));
 const config=o.configuration;let done=0;
 const sample=session(0).bars.map(b=>b.close);
 return {options:o,sample,step(max=4){
  if(!Number.isInteger(max)||max<1||max>20)throw Error('Invalid chunk size.');
  for(let n=0;n<max&&done<o.sessions;n++,done++){
   const market=session(done),donor=session((done+shift)%o.sessions),stream=signals(donor,config);
   for(const exit of exits){
    const h={...config,exit},r=replay(market,h),stress=replay(market,h,true),control=replay(market,h,false,stream);
    accumulate(results[exit],r,stress,control,Number(done>=Math.floor(o.sessions/2)),condition(done));
   }
  }
  return {done,total:o.sessions,completed:done===o.sessions};
 },report(){
  if(done!==o.sessions)throw Error('Complete the experiment first.');
  return {revision,source:'synthetic',options:o,randomControl:'signal days cyclically shuffled; timing/side opportunities preserved, trade counts may differ',risk:{contracts:1,capital:500,maxTradeRisk:modelRisk[o.product],maxDailyLoss:50,maxTrades:3},sample,results:JSON.parse(JSON.stringify(results))};
 }};
}
return Object.freeze({revision,scenarios,grammar,createInput,experiment});
