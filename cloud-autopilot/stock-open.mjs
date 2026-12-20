// Independent prospective virtual portfolios. This module has no broker order path.
import {ruleFor} from './futures-rules.mjs';
import {features,spreadBps} from './strategy.mjs';
import {selectedModel,responseOptions} from './ai-model.mjs';
import {usage} from './decisions.mjs';
const clock=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const minute=60000, start=510,end=630, capital=50,slip=.0001;
const key='stock-open-v1';
const lines=[['vwapBounce','Strict VWAP'],['vwapBounceRelaxed','Relaxed VWAP'],['adaptive','SMA + ATR'],['regime','Regime selector'],['regimeReserve','Regime + reserve'],['none','No trade']];
const active=s=>s&&['registered','running'].includes(s.status);
export const stockOpenActions=new Set(['stockOpenStatus','stockOpenRegister','stockOpenCancel','stockOpenModelCheck']);
export function central(ts){const p=Object.fromEntries(clock.formatToParts(ts).map(x=>[x.type,x.value]));return {date:p.year+'-'+p.month+'-'+p.day,m:+p.hour*60+ +p.minute}}
export function nextWeekday(ts){let d=new Date(central(ts).date+'T00:00:00Z');do{d=new Date(+d+86400000)}while([0,6].includes(d.getUTCDay()));return d.toISOString().slice(0,10)}
export function shouldTick(ts){const {date,m}=central(ts);return ![0,6].includes(new Date(date+'T00:00:00Z').getUTCDay())&&m>=start&&m<=end+5}
function portfolio(id,name){return {id,name,cash:capital,reserve:0,position:null,peak:capital,drawdown:0,signals:0,trades:[],last:null}}
export function register(ts,ai){return {version:1,date:nextWeekday(ts),registeredAt:ts,status:'registered',symbol:'SPY',capital,ai,aiAttempts:0,aiCost:0,aiUnknown:0,observed:0,missed:0,lastMinute:null,lastQuote:null,bars:[],portfolios:[...lines,...(ai?[['ai','AI prompt shadow']]:[])].map(([id,name])=>portfolio(id,name))}}
const validNum=x=>Number.isFinite(x)&&x>0;
function usableQuote(q,now){const age=now-Date.parse(q?.t);return age>=0&&age<=15000&&validNum(q?.bp)&&validNum(q?.ap)&&q.ap>=q.bp}
function mark(p,bid){const value=p.cash+p.reserve+(p.position?p.position.qty*bid*(1-slip):0);p.peak=Math.max(p.peak,value);p.drawdown=Math.max(p.drawdown,p.peak-value);p.lastMark=value;return value}
function close(p,q,at,reason){const pos=p.position,price=q.bp*(1-slip),proceeds=pos.qty*price;p.cash+=proceeds;p.trades.push({entryAt:pos.at,exitAt:at,entry:pos.price,exit:price,qty:pos.qty,net:proceeds-pos.cost,reason,signal:pos.signal});p.position=null;mark(p,q.bp)}
function open(p,q,at,sig,grid){const price=q.ap*(1+slip),qty=Math.floor(p.cash/price*1e9)/1e9;if(qty<=0)return;const cost=qty*price;p.cash-=cost;p.position={qty,price,cost,at,stop:price-sig.stopTicks*grid,target:price+sig.targetTicks*grid,signal:sig.route?.strategy||p.id};mark(p,q.bp)}
// One tick proxy equals 0.5bp of the first observed opening price. The same
// closed-bar rules run on that fixed price grid; this is a stock adaptation,
// not a MES replication. No entries on incomplete opening-window history.
export function stockSignals(rows){
 if(rows.length<16)return {};
 const grid=rows[0].o*.00005;if(!validNum(grid))return {};
 const toTick=x=>Math.round(x/grid);
 const bars=rows.map(b=>({open:toTick(b.o),high:toTick(b.h),low:toTick(b.l),close:toTick(b.c),volume:b.v}));
 const signals={grid};
 for(const id of ['vwapBounce','vwapBounceRelaxed','adaptive','regime']){
  const s=ruleFor(id,bars)(bars.length-1);signals[id]=s?.side===1?s:null;
 }
 return signals;
}
function collectBars(s,rows,now){
 const seen=new Set(s.bars.map(x=>Date.parse(x.t))),cutoff=Math.floor(now/minute)*minute;
 for(const b of Array.isArray(rows)?rows:[]){
  const t=Date.parse(b?.t);if(!Number.isFinite(t)||t%minute||t>=cutoff||seen.has(t)||!['o','h','l','c','v'].every(k=>validNum(b[k]))||b.l>Math.min(b.o,b.c)||b.h<Math.max(b.o,b.c))continue;
  const w=central(t);if(w.date!==s.date||w.m<start||w.m>=end)continue;
  seen.add(t);s.bars.push({t:new Date(t).toISOString(),o:b.o,h:b.h,l:b.l,c:b.c,v:b.v,...(validNum(b.vw)?{vw:b.vw}:{})});
 }
 s.bars.sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
}
function contiguous(s,ts){const expected=central(ts).m-start;return s.bars.length===expected&&s.bars.every((b,i)=>central(Date.parse(b.t)).m===start+i)}
const dataHost='https://data.alpaca.markets';
async function get(env,path){
 if(!env.ALPACA_PAPER_KEY||!env.ALPACA_PAPER_SECRET)throw Error('Alpaca data credentials missing.');
 // Only these two read-only market data endpoints, never the brokerage host.
 if(!path.startsWith('/v2/stocks/SPY/bars?')&&path!=='/v2/stocks/SPY/quotes/latest?feed=iex')throw Error('Invalid market data path.');
 const r=await fetch(dataHost+path,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(9000),headers:{'APCA-API-KEY-ID':env.ALPACA_PAPER_KEY,'APCA-API-SECRET-KEY':env.ALPACA_PAPER_SECRET}});
 if(!r.ok)throw Error('Alpaca IEX data HTTP '+r.status);return r.json();
}
const stockPrompt='Paper stock simulation only. Compare completed minute OHLCV bars, rolling 30-minute VWAP if available, price range, spread cost, minutes to close and SPY context if available. Missing features are unknown, never invent them. Prefer hold unless evidence supports an entry after estimated spread cost. Avoid chasing a move or assuming a rising price will continue. Choose buy when flat, sell only an existing long, or hold. Give a short factual reason, no forecasts.';
async function ask(env,model,input,system=stockPrompt){
 if(!env.OPENAI_API_KEY)throw Error('OpenAI secret missing.');
 const r=await fetch('https://api.openai.com/v1/responses',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model,...responseOptions(model,{legacyTemperature:true}),store:false,max_output_tokens:240,input:[{role:'system',content:system},{role:'user',content:JSON.stringify(input)}],text:{format:{type:'json_schema',name:'paper',strict:true,schema:{type:'object',additionalProperties:false,properties:{side:{type:'string',enum:['buy','sell','hold']},reason:{type:'string'}},required:['side','reason']}}}})});
 if(!r.ok)throw Error('OpenAI HTTP '+r.status);
 const result=await r.json(),tokens=usage(result,model);let choice;
 try{choice=JSON.parse(result.output?.flatMap(o=>o.content||[]).find(c=>c.type==='output_text')?.text||'{}')}catch{}
 if(result.status!=='completed'||!['buy','sell','hold'].includes(choice?.side)||typeof choice.reason!=='string')return {tokens,side:'error'};
 return {tokens,side:choice.side,reason:choice.reason.slice(0,220)};
}
function finish(s,q,now){
 const flat=!!q||s.portfolios.every(p=>!p.position);
 for(const p of s.portfolios){
  if(q&&p.position)close(p,q,now,'window end');
  if(!p.position&&p.id==='regimeReserve'&&p.cash>capital){p.reserve+=p.cash-capital;p.cash=capital;}
 }
 s.status=flat&&s.observed>=100?'complete':'incomplete';s.finishedAt=now;
 s.note=flat?(s.observed>=100?'Window ended. Exploratory observation only.':'Window ended with insufficient quote coverage.'):'No fresh closing quote. Open virtual positions are unresolved; no final P&L.';
}
// One minute observation at most. Save before any optional paid AI request.
export async function advance(env,storage,now=Date.now(),io={get,ask}){
 const s=await storage.get(key);if(!active(s))return;
 const w=central(now);
 if(w.date>s.date||w.date===s.date&&w.m>end+1){finish(s,null,now);await storage.put(key,s);return}
 if(w.date!==s.date||w.m<start)return;
 const m=Math.floor(now/minute);
 if(s.lastMinute===m)return;
 s.lastMinute=m;s.status='running';await storage.put(key,s);
 let q=null;
 try{
  const result=await io.get(env,'/v2/stocks/SPY/quotes/latest?feed=iex');
  const at=io.get===get?Date.now():now;
  if(usableQuote(result.quote,at)&&central(at).date===s.date&&central(at).m<=end+1){q=result.quote;s.lastQuote=q;s.lastQuoteAt=at}
 }catch{}
 if(w.m>=end){if(q||w.m===end+1)finish(s,q,now);await storage.put(key,s);return}
 if(!q){s.missed++;s.note='No fresh quote; no simulated fills.';await storage.put(key,s);return}
 s.observed++;s.note='';
 const quoteAt=s.lastQuoteAt;
 // Only fill or mark at a fresh quote, never at retrospective high/low.
 const exited=new Set();
 for(const p of s.portfolios){mark(p,q.bp);if(p.position){const bid=q.bp*(1-slip);if(bid<=p.position.stop||bid>=p.position.target){close(p,q,quoteAt,bid<=p.position.stop?'observed stop':'observed target');exited.add(p.id)}}}
 if(central(quoteAt).m>=end-1){await storage.put(key,s);return}
 try{
  const b=await io.get(env,'/v2/stocks/SPY/bars?'+new URLSearchParams({timeframe:'1Min',feed:'iex',adjustment:'raw',sort:'asc',start:s.date+'T00:00:00Z',end:new Date(Math.floor(now/minute)*minute-1).toISOString(),limit:'1000'}));
  if(b.next_page_token)throw Error('incomplete bars');collectBars(s,b.bars,now);
 }catch{s.note='IEX bars unavailable; no new entries.';await storage.put(key,s);return}
 const eligible=contiguous(s,now)&&spreadBps(q)<=10;
 const freshNow=()=>io.get===get?Date.now():now;
 const entryAllowed=()=>usableQuote(q,freshNow())&&central(freshNow()).date===s.date&&central(freshNow()).m<end-1;
 const sig=eligible?stockSignals(s.bars):{};
 const candidates=[];
 for(const p of s.portfolios){
  if(p.id==='none'||p.id==='ai'||p.position||exited.has(p.id)||p.trades.length>=3||p.cash<capital-1)continue;
  const x=sig[p.id==='regimeReserve'?'regime':p.id];if(!x)continue;p.signals++;p.last='Long signal';
  candidates.push({p,x});
 }
 if(candidates.length){
  try{const result=await io.get(env,'/v2/stocks/SPY/quotes/latest?feed=iex'),at=freshNow(),nq=result.quote;
   if(usableQuote(nq,at)&&central(at).date===s.date&&central(at).m<end-1&&spreadBps(nq)<=10)for(const {p,x} of candidates)open(p,nq,at,x,sig.grid);
   else for(const {p} of candidates)p.last='Signal skipped: fresh quote unavailable';
  }catch{for(const {p} of candidates)p.last='Signal skipped: quote request failed';}
 }
 const p=s.portfolios.find(x=>x.id==='ai');
 if(p&&eligible&&s.bars.length>=5&&w.m%5===0&&s.aiAttempts<24&&!exited.has(p.id)&&(p.position||p.trades.length<3&&p.cash>=capital-1)&&entryAllowed()){
  const model=s.model; // immutable model selected at registration
  try{
   const input=features({symbol:'SPY',q,bars:s.bars,benchmark:s.bars,close:now+(end-w.m)*minute,budget:capital,shares:p.position?.qty||0,now});
   s.aiAttempts++;s.aiUnknown++;await storage.put(key,s);
   const a=await io.ask(env,model,input);
   if(Number.isFinite(a.tokens?.cost)){s.aiCost+=a.tokens.cost;s.aiUnknown--;}
   p.last=a.side+': '+(a.reason||'AI unavailable');if(a.side==='buy'||a.side==='sell')p.signals++;
   // Re-read only a fresh quote after inference. Never fill at the pre-AI quote.
   const latest=await io.get(env,'/v2/stocks/SPY/quotes/latest?feed=iex'),at=freshNow(),nq=latest.quote;
   if(usableQuote(nq,at)&&central(at).date===s.date&&central(at).m<end-1){
    if(p.position&&a.side==='sell')close(p,nq,at,'AI sell');
    if(!p.position&&a.side==='buy'&&spreadBps(nq)<=10)open(p,nq,at,{stopTicks:12,targetTicks:24},s.bars[0].o*.00005);
   }
  }catch{p.last='AI or quote unavailable; no AI fill'}
 }
 await storage.put(key,s);
}
function publicState(s){
 if(!s)return null;
 const {bars,...summary}=s;return {...summary,barsAvailable:bars.length,portfolios:s.portfolios.map(p=>{const equity=p.position?(['incomplete','canceled'].includes(s.status)?null:(p.lastMark??null)):p.cash+p.reserve;return {...p,equity,net:equity===null?null:equity-capital}})}
}
export async function stockOpen(obj,body,now=Date.now()){
 const storage=obj.ctx.storage,model=selectedModel(obj.env);
 if(body.action==='stockOpenStatus')return {stockOpenVersion:1,model,study:publicState(await storage.get(key))};
 if(obj.stockOpenBusy)return {error:'Stock open lab busy. Refresh and try again.'};
 obj.stockOpenBusy=true;
 try{
  if(body.action==='tick'){await advance(obj.env,storage,now);return {}}
  const s=await storage.get(key);
  if(body.action==='stockOpenRegister'){
   if(Object.keys(body).some(k=>!['action','includeAI','confirm'].includes(k))||body.confirm!==true||typeof body.includeAI!=='boolean')throw Error('Confirm the fixed next-weekday plan.');
   if(active(s)||s?.date===nextWeekday(now))throw Error('A trial is already registered for this date.');
   if(!obj.env.ALPACA_PAPER_KEY||!obj.env.ALPACA_PAPER_SECRET)throw Error('Alpaca data credentials missing.');
   const study=register(now,body.includeAI);study.model=model;
   if(body.includeAI&&model!=='gpt-6-luna')throw Error('Luna must be configured before enabling the AI shadow.');
   await storage.put(key,study);return {stockOpenVersion:1,model,study:publicState(study)};
  }
  if(body.action==='stockOpenCancel'){
   if(!active(s))throw Error('No active trial.');
   s.status='canceled';s.note='Canceled; remaining virtual positions are unresolved.';await storage.put(key,s);return {stockOpenVersion:1,model,study:publicState(s)};
  }
  if(body.action==='stockOpenModelCheck'){
   if(body.confirm!==true||model!=='gpt-6-luna')throw Error('Configure Luna and confirm one synthetic API call.');
   const date=central(now).date;if(await storage.get('stock-open-model-check')===date)throw Error('Synthetic API check already attempted today.');
   await storage.put('stock-open-model-check',date);
   const result=await ask(obj.env,model,{synthetic:true},'Synthetic connectivity check only. Return hold and a brief reason. No market data or broker orders.');
   if(result.side!=='hold')throw Error('Luna response did not pass the synthetic check.');
   return {stockOpenVersion:1,model,modelCheck:'passed',usage:result.tokens};
  }
  throw Error('Unknown stock trial action.');
 }catch(e){return {error:e.message||'Stock open lab unavailable.'}}finally{obj.stockOpenBusy=false}
}
