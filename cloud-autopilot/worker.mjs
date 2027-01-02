import {campaignAdvance} from './mes-ai-campaign.mjs';
import {researchMonitor} from './research-monitor.mjs';
import {mesSchedule,mesScheduleKey,mesLunaScheduleKey,mesScoreScheduleKey,mesScoreRepeatScheduleKey} from './mes-ai-scheduler.mjs';
import {stockOpen,shouldTick} from './stock-open.mjs';
import {selectedModel,responseOptions} from './ai-model.mjs';
import {lab} from './lab.mjs';
import {route,handle} from './desk.mjs';
import {futuresLab,futuresObjectName} from './futures.mjs';
import { DurableObject } from "cloudflare:workers";
const PAPER="https://paper-api.alpaca.markets",DATA="https://data.alpaca.markets",AI="https://api.openai.com";
const finite=n=>typeof n==="number"&&Number.isFinite(n);
function fresh(q,now=Date.now()){const age=now-Date.parse(q?.t);return finite(q?.bp)&&finite(q?.ap)&&q.bp>0&&q.ap>q.bp&&age>=0&&age<=30000}
function features(samples,quote,oi){
 const volume=samples.reduce((a,s)=>a+s.size,0),buy=samples.reduce((a,s)=>a+(s.side==="buy"?s.size:0),0),known=samples.reduce((a,s)=>a+(s.side!=="unknown"?s.size:0),0);
 return {sampledVolume:volume,buyShare:volume?buy/volume:0,classifiedShare:volume?known/volume:0,openInterest:oi,spread:(quote.ap-quote.bp)/quote.ap,samples:samples.length};
}
function qualifies(f){return f.samples>=5&&f.openInterest>0&&f.sampledVolume/f.openInterest>=0.1&&f.buyShare>=0.7&&f.classifiedShare>=0.8&&f.spread<=0.15}
function classify(t,q){const age=Date.parse(t?.t)-Date.parse(q?.t);if(!fresh(q,Date.parse(t?.t))||age<=0||!finite(t?.p))return "unknown";return t.p>=q.ap?"buy":t.p<=q.bp?"sell":"unknown"}
function orderIntent({positions,orders,quote,account,contract,grade,signal,minutesLeft,budget=250,entriesToday=0,now=Date.now()}){
 if(!fresh(quote,now)||account.trading_blocked!==false||!Array.isArray(positions)||!Array.isArray(orders)||orders.length||positions.length>1)return null;
 if(positions.length){const p=positions[0],qty=Number(p.qty),entry=Number(p.avg_entry_price);if(p.symbol!==contract.symbol||p.side!=="long"||qty!==1||!(entry>0))return null;const ret=quote.bp/entry-1;return ret<=-0.2||ret>=0.4||minutesLeft<=30?{side:"sell",qty:1,limit_price:quote.bp,position_intent:"sell_to_close"}:null}
 if(contract.tradable!==true||contract.status!=="active"||Number(contract.size)!==100||Date.parse(contract.expiration_date+"T00:00:00Z")-now<7*86400000||minutesLeft<=60||entriesToday>=3||!signal||!Number.isInteger(grade)||grade<80||quote.ap*100+1.3>budget||Number(account.buying_power)<quote.ap*100+1.3)return null;
 return {side:"buy",qty:1,limit_price:quote.ap,position_intent:"buy_to_open"};
}
function parseGrade(json){const output=json.output?.flatMap(o=>o.content||[]).find(c=>c.type==="output_text");if(json.status!=="completed"||!output)throw Error("AI response incomplete");const g=JSON.parse(output.text);if(!Number.isInteger(g.grade)||g.grade<0||g.grade>100||typeof g.reason!=="string")throw Error("Invalid AI grade");return g}

const json=(x,status=200)=>Response.json(x,{status,headers:{"Cache-Control":"no-store"}});
function settings(env){
 const mode=env.RUN_MODE||"CHECK",feed=env.OPTION_FEED||"indicative",symbol=env.OPTION_SYMBOL||"";
 if(!["OFF","CHECK","OBSERVE","PAPER"].includes(mode)||!["indicative","opra"].includes(feed))throw Error("Invalid configuration");
 if(mode!=="OFF"&&(!env.ALPACA_PAPER_KEY||!env.ALPACA_PAPER_SECRET||!env.OPENAI_API_KEY))throw Error("Missing provider secrets");
 if((mode==="OBSERVE"||mode==="PAPER")&&!/^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(symbol))throw Error("Set exact OCC OPTION_SYMBOL");
 if(mode==="PAPER"&&(feed!=="opra"||!env.ALPACA_PAPER_ACCOUNT_ID||env.PAPER_EXECUTE!=="YES"))throw Error("Paper execution requires OPRA, dedicated account ID and explicit opt-in");
 return {mode,feed,symbol,model:selectedModel(env)};
}
async function api(env,base,route,body){
 const headers=base===AI?{Authorization:"Bearer "+env.OPENAI_API_KEY}:{"APCA-API-KEY-ID":env.ALPACA_PAPER_KEY,"APCA-API-SECRET-KEY":env.ALPACA_PAPER_SECRET};
 const r=await fetch(base+route,{method:body===undefined?"GET":"POST",headers:{...headers,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),redirect:"manual",signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw Error(new URL(base).hostname+" HTTP "+r.status);return r.json();
}
async function grade(env,c,f){
 return parseGrade(await api(env,AI,"/v1/responses",{model:c.model,...responseOptions(c.model),store:false,max_output_tokens:250,input:[{role:"system",content:"Rate the quality of these numerical options snapshot features, not probability of profit. Treat unknowns conservatively. Do not issue trade instructions. Return integer 0–100 and brief reason."},{role:"user",content:JSON.stringify(f)}],text:{format:{type:"json_schema",name:"signal_grade",strict:true,schema:{type:"object",properties:{grade:{type:"integer"},reason:{type:"string"}},required:["grade","reason"],additionalProperties:false}}}}));
}
export default {
 async scheduled(_controller,env,ctx){
  if(_controller.cron==='* * * * *'){
   if(env.MES_AI_SCORE_CAMPAIGN_20270102==='YES')ctx.waitUntil(env.AUTOPILOT.getByName(futuresObjectName).fetch('https://internal/desk',{method:'POST',body:JSON.stringify({action:campaignAdvance})}).catch(()=>console.warn('MES campaign unavailable')));
   return; // dedicated campaign schedule; existing cron behavior is unchanged
  }
  ctx.waitUntil(env.AUTOPILOT.getByName(futuresObjectName).fetch('https://internal/discovery-tick',{method:'POST'}).catch(()=>console.warn('Futures discovery unavailable')));
  if(shouldTick(_controller.scheduledTime??Date.now()))ctx.waitUntil(env.AUTOPILOT.getByName('stock-open-v1').fetch('https://internal/stock-open-tick',{method:'POST'}).catch(()=>console.warn('Stock open shadow unavailable')));
  if(new Date(_controller.scheduledTime??Date.now()).getUTCMinutes()%5===1){
   ctx.waitUntil(env.AUTOPILOT.getByName('strategy-lab-v1').fetch('https://internal/lab-tick',{method:'POST'}).catch(()=>console.warn('Strategy Lab unavailable')));
  }
  ctx.waitUntil((async()=>{const r=await env.AUTOPILOT.getByName("singleton").fetch("https://internal/tick",{method:"POST"});if(!r.ok)throw Error("Autopilot tick failed; see private Worker logs")})())},
 async fetch(req,env){
  if(req.method==='GET'&&new URL(req.url).pathname==='/health')return json({version:'77.6',researchCollectionVersion:1,studyAutomationVersion:1,discoveryVersion:1,directorVersion:1,directorV2Version:2,researchForwardVersion:1,stockHistoryVersion:1,stockHistoryRedirectMode:'manual',stockDiscoveryCacheVersion:1,mesAIComparisonVersion:3,mesScoreResearchVersion:4,researchMonitorVersion:2,mesCampaignVersion:1,mesCampaignEnabled:env.MES_AI_SCORE_CAMPAIGN_20270102==='YES',mesScoreRepeatEnabled:env.MES_AI_SCORE_REPEAT_20270101==='YES',mesScoreResearchEnabled:env.MES_AI_SCORE_20270101==='YES',mesLunaResearchVersion:1,mesLunaResearchEnabled:env.MES_AI_LUNA_20270101==='YES',mesAIComparisonEnabled:env.MES_AI_COMPARISON_20270101==='YES'});
  const monitor=await researchMonitor(req,env,futuresObjectName);
  if(monitor)return monitor;
  return route(req,env);
 }
};
export class Autopilot extends DurableObject {
 constructor(ctx,env){super(ctx,env);this.running=false;this.db=ctx.storage.sql;this.db.exec("CREATE TABLE IF NOT EXISTS journal (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, event TEXT NOT NULL, payload TEXT NOT NULL)");this.db.exec("CREATE INDEX IF NOT EXISTS journal_ts ON journal(ts)")}
 log(event,data={}){this.db.exec("INSERT INTO journal (ts,event,payload) VALUES (?,?,?)",Date.now(),event,JSON.stringify(data));console.log("Autopilot:",event,event==="error"?String(data.message).slice(0,180):"")}
 async runMesScheduler(launch=false,luna=false,score=false,repeat=false){
  if(this.mesScheduleBusy)return {status:'scheduled',reason:'Scheduler already active'};
  this.mesScheduleBusy=true;
  try{return await mesSchedule(this.ctx.storage,this.env,async(resume)=>{const r=await this.env.AUTOPILOT.getByName(futuresObjectName).fetch('https://internal/desk',{method:'POST',body:JSON.stringify({action:repeat?'futuresMESScoreRepeatAdvance':score?'futuresMESScoreAdvance':luna?'futuresMESLunaAdvance':'futuresAIComparisonAdvance',...((score||repeat)&&resume?{resume:true}:{})})});return r.json()},{launch,luna,score,repeat})}finally{this.mesScheduleBusy=false}
 }
 async alarm(){
  if(await this.ctx.storage.get(mesScheduleKey))return this.runMesScheduler();
  if(await this.ctx.storage.get(mesScoreRepeatScheduleKey))return this.runMesScheduler(false,false,false,true);
  if(await this.ctx.storage.get(mesScoreScheduleKey))return this.runMesScheduler(false,false,true);
  if(await this.ctx.storage.get(mesLunaScheduleKey))return this.runMesScheduler(false,true);
  if(this.ctx.id?.name===futuresObjectName)return futuresLab(this,{},true);
  if(this.env.RUN_MODE==='STOCKS')await handle(this,null,true);
 }
 async fetch(req){
  if(req.method==='POST'&&new URL(req.url).pathname==='/mes-score-repeat-launch')return json(await this.runMesScheduler(true,false,false,true));
  if(req.method==='POST'&&new URL(req.url).pathname==='/mes-score-launch')return json(await this.runMesScheduler(true,false,true));
  if(req.method==='POST'&&new URL(req.url).pathname==='/mes-luna-launch')return json(await this.runMesScheduler(true,true));
  if(req.method==='POST'&&new URL(req.url).pathname==='/mes-ai-launch')return json(await this.runMesScheduler(true));
  if(req.method==='POST'&&new URL(req.url).pathname==='/discovery-tick'&&this.ctx.id?.name===futuresObjectName)return json(await futuresLab(this,{action:'futuresDiscoveryTick'}));
  if(req.method==='POST'&&new URL(req.url).pathname==='/stock-open-tick')return json(await stockOpen(this,{action:'tick'}));
  if(new URL(req.url).pathname==='/lab-tick')return json(await lab(this,'tick'));
  if(new URL(req.url).pathname==="/desk")return handle(this,req);
  if(req.method!=="POST"||new URL(req.url).pathname!=="/tick")return json({error:"not found"},404);
  if(this.env.RUN_MODE==="STOCKS")return handle(this,req,true);
  if(this.running)return json({status:"busy"});
  this.running=true;
  try{await this.tick();return json({status:"ok"})}catch(e){this.log("error",{message:e instanceof Error?e.message:"Unknown error"});return json({status:"error"},500)}finally{this.running=false}
 }
 async tick(){
  const env=this.env,c=settings(env),store=this.ctx.storage;
  if(c.mode==="OFF")return;
  let s=await store.get("state")||{symbol:c.symbol,day:"",entries:0,samples:[],seen:[],previous:null,checkPassed:false};
  const save=()=>store.put("state",s);
  if(c.mode==="CHECK"){
   if(s.checkPassed)return;
   if(Date.now()-(s.lastCheckAttemptV2||0)<900000)return;
   s.lastCheckAttemptV2=Date.now();await save();
   const account=await api(env,PAPER,"/v2/account");
   const chain=await api(env,DATA,"/v1beta1/options/snapshots/SPY?feed="+c.feed+"&limit=1");
   if(!account.id||!Object.values(chain.snapshots||{}).some(x=>x.latestQuote))throw Error("Connectivity check missing account or option quote");
   const g=await grade(env,c,{sampledVolume:0,buyShare:0,classifiedShare:0,openInterest:0,spread:0.1,samples:0,source:"synthetic connectivity check only"});
   s.checkPassed=true;await save();this.log("connectivity_passed",{paper:true,marketData:true,ai:true,syntheticGrade:g});return;
  }
  if(!s.checkPassed)throw Error("Run CHECK successfully first");
  if(s.pending){this.log("manual_reconciliation_required",{clientOrderId:s.pending.client_order_id});return}
  if(s.symbol&&s.symbol!==c.symbol)throw Error("Contract change requires manual state review; do not reset with exposure");
  s.symbol=c.symbol;
  const clock=await api(env,PAPER,"/v2/clock");if(!clock.is_open)return;
  const day=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(Date.now());
  if(s.day!==day){s.day=day;s.entries=0;s.samples=[];s.seen=[];s.previous=null}
  const contract=await api(env,PAPER,"/v2/options/contracts/"+encodeURIComponent(c.symbol));
  const snaps=await api(env,DATA,"/v1beta1/options/snapshots?symbols="+encodeURIComponent(c.symbol)+"&feed="+c.feed);
  const snap=snaps.snapshots?.[c.symbol],q=snap?.latestQuote,t=snap?.latestTrade,now=Date.now();
  if(!q||!t||!finite(q.bp)||!finite(q.ap)||q.bp<0||q.ap<=0||q.ap<q.bp)throw Error("Invalid snapshot");
  s.samples=s.samples.filter(x=>now-x.observed<=300000);
  const identity=JSON.stringify([t.t,t.p,t.s,t.x,t.c]),age=now-Date.parse(t.t);
  if(!s.seen.includes(identity)&&age>=0&&age<=300000&&Number.isInteger(t.s)&&t.s>0){
   s.samples.push({size:t.s,side:classify(t,s.previous),observed:Date.parse(t.t)});s.seen.push(identity);s.seen=s.seen.slice(-1000)
  }
  s.previous=q;await save();
  const f=features(s.samples,q,Number(contract.open_interest)||0);
  const signal=c.feed==="opra"&&fresh(q)&&qualifies(f);let g=null;
  if(signal){try{g=await grade(env,c,{...f,feed:c.feed,openInterestDate:contract.open_interest_date})}catch(e){this.log("grade_error",{message:e.message})}}
  this.log("observation",{symbol:c.symbol,feed:c.feed,quote:q,features:f,ruleSignal:signal,grade:g,model:c.model,source:"sparse sampled snapshots; not complete options flow"});
  // Retain 120 calendar days of private observations.
  if(s.lastPruneDay!==day){this.db.exec("DELETE FROM journal WHERE ts < ?",Date.now()-120*86400000);s.lastPruneDay=day;await save()}
  if(c.mode!=="PAPER")return;
  const account=await api(env,PAPER,"/v2/account");
  if(account.id!==env.ALPACA_PAPER_ACCOUNT_ID)throw Error("Dedicated paper account mismatch");
  const positions=await api(env,PAPER,"/v2/positions"),orders=await api(env,PAPER,"/v2/orders?status=open&limit=500");
  if(positions.some(p=>p.symbol!==c.symbol)||orders.some(o=>o.symbol!==c.symbol))throw Error("Unrelated paper exposure");
  this.log("paper_account",{equity:account.equity,cash:account.cash,positions:positions.map(p=>({symbol:p.symbol,qty:p.qty,avgEntry:p.avg_entry_price,unrealizedPnl:p.unrealized_pl})),orders:orders.map(o=>({id:o.id,status:o.status,side:o.side,filledQty:o.filled_qty}))});
  const quotes=await api(env,DATA,"/v1beta1/options/quotes/latest?symbols="+encodeURIComponent(c.symbol)+"&feed=opra"),quote=quotes.quotes?.[c.symbol];
  const minutesLeft=(Date.parse(clock.next_close)-Date.now())/60000;
  if(!Number.isFinite(minutesLeft)||minutesLeft<=0)return;
  const intent=orderIntent({positions,orders,quote,account,contract,grade:g?.grade,signal:signal&&Date.now()-now<=45000,minutesLeft,budget:250,entriesToday:s.entries});
  if(!intent)return;
  const client_order_id="tp-"+crypto.randomUUID().replace(/-/g,"");
  s.pending={client_order_id,intent};if(intent.side==="buy")s.entries++;await save();
  this.log("paper_intent",{client_order_id,intent});
  const result=await api(env,PAPER,"/v2/orders",{symbol:c.symbol,type:"limit",time_in_force:"day",client_order_id,...intent,limit_price:String(intent.limit_price)});
  this.log("paper_order",{id:result.id,client_order_id,status:result.status});s.pending=null;await save();
 }
}
export {settings, fresh, classify, qualifies, orderIntent, parseGrade};

