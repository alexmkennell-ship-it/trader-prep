// Test support only: markets whose right answer is known in advance.
// Not imported by the Worker.
import {cacheControl,configureCache,storeCache,fingerprint} from './futures-cache.mjs';
import {discoveryTick} from './futures-discovery.mjs';
import {directorCommand as v1Command} from './futures-director.mjs';
import {directorCommand,directorTick} from './futures-director-v2.mjs';
import {rng} from './director-v2-stats.mjs';
export class Storage{
 constructor(){this.map=new Map()}
 async get(k){return structuredClone(this.map.get(k))}
 async put(k,v){for(const [key,val] of Object.entries(typeof k==='string'?{[k]:v}:k))this.map.set(key,structuredClone(val))}
 async delete(k){this.map.delete(k)}
}
// One-minute volatility in ticks, roughly 16% (MES) and 16% (MNQ) annualized.
export const volatility={MES:14,MNQ:50};
const base={MES:7000,MNQ:25000};
// profitable:  a volume-backed breakout that keeps running (strength = drift per minute / volatility)
// moderate:    the same pattern at about half the strength
// random:      pure random walk; every strategy loses its costs
// costKilled:  the same breakout, too weak to pay fees and slippage
// decayed:     profitable while training, gone in the later windows
// drift:       a steady one-way market; anything long makes money, no timing skill
// downtrend:   the same, falling
// reversal:    rises through training, then falls through every later window
// changingVol, changingVolDrift: as random and drift, but volatility wanders from
//              day to day (log scale .5) and jumps 50% in the later windows
// profitableVol, profitableDrift: the real breakout, inside those conditions
export const markets={
 profitable:{strength:.45},moderate:{strength:.25},random:{strength:0},costKilled:{strength:.04},decayed:{strength:.45,until:.6},drift:{strength:0,trend:.12},downtrend:{strength:0,trend:-.12},
 reversal:{strength:0,trend:.12,flip:.6},changingVol:{strength:0,vol:.5},changingVolDrift:{strength:0,trend:.12,vol:.5},
 profitableVol:{strength:.45,vol:.5},profitableDrift:{strength:.45,trend:.06}
};
export function syntheticSession(random,product,start,{strength=0,trend=0,scale=1}={}){
 const normal=()=>Math.sqrt(-2*Math.log(1-random()))*Math.cos(2*Math.PI*random()),sigma=volatility[product]*scale,bars=[],side=random()<.5?1:-1,at=25+Math.floor(random()*50);
 let p=base[product]*4;
 for(let i=0;i<120;i++){
  const o=Math.round(p),live=strength>0&&i>=at&&i<at+30;let h=o,l=o;
  const push=(live?side*sigma*(i===at?2.2*Math.min(1,strength*3):strength):0)+trend*sigma;
  for(let k=0;k<10;k++){p+=normal()*sigma/Math.sqrt(10)+push/10;h=Math.max(h,Math.round(p));l=Math.min(l,Math.round(p))}
  bars.push({time:new Date(start+i*60000).toISOString(),instrumentId:1,open:o/4,high:h/4,low:l/4,close:Math.round(p)/4,volume:Math.round((strength>0&&i===at?2:1)*(800+random()*400))});
 }
 return {source:'databento',product,missingEdges:0,bars};
}
const weekday=n=>{const d=new Date(Date.UTC(2026,3,1));for(let i=0;i<n;){d.setUTCDate(d.getUTCDate()+1);if(d.getUTCDay()%6)i++}return +d+13.5*3600000};
// Session i of n. Pure function of its arguments, so any run can be repeated.
export function marketSession(market,product,seed,i,n){
 const {until,flip,vol,...m}=typeof market==='string'?markets[market]:market;
 if(until!==undefined&&i>=n*until)delete m.strength;
 if(flip!==undefined&&i>=n*flip)m.trend=-m.trend;
 if(vol){
  let level=0;for(let k=Math.max(0,i-25);k<=i;k++){const r=rng(seed*104729+k);level=.8*level+.6*(2*(r()+r()+r())-3)}
  m.scale=Math.min(2.5,Math.max(.4,Math.exp(vol*level*.6)))*(i>=n*.6?1.5:1);
 }
 return syntheticSession(rng(seed*7919+i),product,weekday(i+1),m);
}
export async function fillCache(s,product,from,to,market,seed){
 const c=await cacheControl(s);if(!c.enabled)await configureCache(s,c,true);
 for(let i=from;i<to;i++){
  const input=marketSession(market,product,seed,i,to),start=weekday(i+1);
  await storeCache(s,c,{product,start:new Date(start).toISOString(),end:new Date(start+7200000).toISOString()},input,await fingerprint(input));
 }
}
// V77 and V77.1 registered against the cache, then marked finished without
// results: enough history for V77.2 to start without replaying both campaigns.
export async function finishedHistory(s){
 await discoveryTick(s,{autoStart:true});
 const d=await s.get('futuresDiscovery:v1');d.status='completed';await s.put('futuresDiscovery:v1',d);
 await v1Command(s,{action:'futuresDirectorStart',directorVersion:1,confirm:true,maxCents:0});
 const v=await s.get('futuresDirector:v1');v.status='completed';
 for(const [product,j] of Object.entries(v.jobs))if(j.phase!=='insufficient-cache'){
  j.phase='no-training-edge';const plan=(await s.get('futuresDirector:v1:'+v.id+':plans'))[product];
  for(const [i,row] of plan.entries())if(row.phase==='training')await s.put('futuresDirector:v1:'+v.id+':'+product+':0:'+i,{date:row.date,dataId:(await s.get([...s.map.keys()].find(k=>k.startsWith('futuresBars')&&k.includes(product+':'+row.spec.start)))).dataId});
 }
 await s.put('futuresDirector:v1',v);
}
export const defaultRisk={MES:43.25,MNQ:18.5},approvedRisk={MES:43.25,MNQ:43.25};
export async function campaign(s,{cents=0,env={},steps=4000,risk=approvedRisk}={}){
 const before=await directorCommand(s,{action:'futuresDirectorV2Status'}),markets=before.preflight.markets.filter(x=>x.eligible&&x.tradableShare[risk[x.product]]>=.25).map(x=>x.product);
 let r=await directorCommand(s,{action:'futuresDirectorV2Start',directorVersion:2,confirm:true,maxCents:cents,markets,maxTradeRisk:risk});
 for(let i=0;i<steps&&r.job.status==='running';i++)r=await directorTick(s,env);
 return r;
}
export async function runMarket(name,{product='MES',sessions=121,seed=1}={}){
 const s=new Storage();await fillCache(s,product,0,sessions,markets[name],seed);await finishedHistory(s);
 const r=await campaign(s);return {storage:s,report:r,product:r.job.products.find(x=>x.product===product)};
}
