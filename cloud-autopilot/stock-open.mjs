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
export const stockOpenActions=new Set(['stockOpenStatus','stockOpenRegister','stockOpenCancel','stockOpenModelCheck','stockOpenHistory','stockOpenArchive']);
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
export function stockSignals(rows,diagnostics=null){
 if(rows.length<16)return {};
 const grid=rows[0].o*.00005;if(!validNum(grid))return {};
 const toTick=x=>Math.round(x/grid);
 const bars=rows.map(b=>({open:toTick(b.o),high:toTick(b.h),low:toTick(b.l),close:toTick(b.c),volume:b.v}));
 const signals={grid};
 for(const id of ['vwapBounce','vwapBounceRelaxed','adaptive','regime']){
  const counts=diagnostics?{}:null;
  const s=ruleFor(id,bars,counts)(bars.length-1);signals[id]=s?.side===1?s:null;
  if(diagnostics)diagnostics[id]={...counts,side:s?.side??0,route:s?.route?.strategy??null};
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
// Journal records only the checks actually performed, not reconstructed history.
function journal(s,now){
 const row={at:now,minute:central(now).m,phase:central(now).m>=end?'close':'session',quote:null,bars:null,decisions:{}};
 s.journal??=[];
 s.journalStartedAt??=now;
 s.journal.push(row);
 const set=(p,code,detail='',extra={})=>{row.decisions[p.id]={code,detail,...extra}};
 for(const p of s.portfolios)set(p,p.id==='none'?'benchmark':'interrupted',p.id==='none'?'No-trade benchmark.':'Check started; outcome not yet recorded.');
 const block=(code,detail)=>{for(const p of s.portfolios)if(row.decisions[p.id].code==='interrupted')set(p,code,detail)};
 const finishLog=(q)=>{for(const p of s.portfolios)if(p.id!=='none')set(p,p.position?'unresolved':p.trades.at(-1)?.exitAt===now?'window_exit':q?'window_closed':'closing_quote_missing',p.position?'No closing quote; virtual position unresolved.':'Session close check.',p.trades.at(-1)?.exitAt===now?{event:'exit'}:{});};
 return {row,set,block,finishLog};
}
function quoteIssue(q,at,date,maxMinute){
 if(!q)return 'quote_missing';
 if(!validNum(q.bp)||!validNum(q.ap)||q.ap<q.bp||!Number.isFinite(Date.parse(q.t)))return 'quote_invalid';
 if(!usableQuote(q,at))return 'quote_stale';
 if(central(at).date!==date||central(at).m>maxMinute)return 'entry_window_ended';
 return null;
}
function signalReason(id,d){
 if(d?.side===-1)return ['short_only','Short signal; long-only trial.'];
 if(!d)return ['warmup','At least 16 completed bars are required.'];
 if(d.selectorWarmup)return ['regime_warmup','Selector requires 31 contiguous completed bars.'];
 if(d.selectorVolatility)return ['regime_volatility','Volatility ratio outside allowed range.'];
 if(d.selectorUnclear)return ['regime_unclear','Market direction/efficiency unclear.'];
 const route=d.selectorTrend?'SMA + ATR':d.selectorPullback?'strict VWAP':null;
 if(d.selectorOpposite)return ['regime_opposite','Routed '+route+' signal opposes regime direction.'];
 if(d.selectorNoSignal)return ['regime_no_signal','Routed '+route+' did not signal.'];
 if(d.trendRejected)return ['vwap_trend','VWAP slope / preceding closes did not establish direction.'];
 if(d.retestRejected)return ['vwap_retest','Retest did not meet distance limits.'];
 if(d.rejectionRejected)return ['vwap_rejection','Rejection candle did not confirm.'];
 return ['no_signal',id==='adaptive'?'No 5/15 SMA crossover.':'No long entry signal.'];
}
// One minute observation at most. Save before any optional paid AI request.
export async function advance(env,storage,now=Date.now(),io={get,ask}){
 const s=await storage.get(key);if(!active(s))return;
 const w=central(now);
 if(w.date>s.date||w.date===s.date&&w.m>end+1){
  const j=journal(s,now);j.row.phase='close';finish(s,null,now);j.finishLog(null);await storage.put(key,s);return
 }
 if(w.date!==s.date||w.m<start)return;
 const m=Math.floor(now/minute);
 if(s.lastMinute===m)return;
 s.lastMinute=m;s.status='running';
 const {row,set,block,finishLog}=journal(s,now);
 await storage.put(key,s);
 let q=null;
 try{
  const result=await io.get(env,'/v2/stocks/SPY/quotes/latest?feed=iex');
  const at=io.get===get?Date.now():now;
  if(usableQuote(result.quote,at)&&central(at).date===s.date&&central(at).m<=end+1){q=result.quote;s.lastQuote=q;s.lastQuoteAt=at}
  row.quote={code:q?'fresh':quoteIssue(result.quote,at,s.date,end+1),ageMs:Number.isFinite(Date.parse(result.quote?.t))?at-Date.parse(result.quote.t):null,spreadBps:q?spreadBps(q):null};
 }catch{row.quote={code:'quote_request_failed'}}
 if(w.m>=end){
  if(q||w.m===end+1){finish(s,q,now);finishLog(q)}
  else block('closing_quote_missing','Waiting for a fresh closing quote.');
  await storage.put(key,s);return
 }
 if(!q){s.missed++;s.note='No fresh quote; no simulated fills.';block(row.quote.code,'No usable fresh IEX quote; no simulated fills.');await storage.put(key,s);return}
 s.observed++;s.note='';
 const quoteAt=s.lastQuoteAt;
 // Only fill or mark at a fresh quote, never at retrospective high/low.
 const exited=new Set();
 for(const p of s.portfolios){mark(p,q.bp);if(p.position){const bid=q.bp*(1-slip);if(bid<=p.position.stop||bid>=p.position.target){close(p,q,quoteAt,bid<=p.position.stop?'observed stop':'observed target');exited.add(p.id);set(p,'exit',p.trades.at(-1).reason,{event:'exit'})}}}
 if(central(quoteAt).m>=end-1){block('entry_window_ended','No new entries in the final minute.');await storage.put(key,s);return}
 try{
  const b=await io.get(env,'/v2/stocks/SPY/bars?'+new URLSearchParams({timeframe:'1Min',feed:'iex',adjustment:'raw',sort:'asc',start:s.date+'T00:00:00Z',end:new Date(Math.floor(now/minute)*minute-1).toISOString(),limit:'1000'}));
  if(b.next_page_token)throw Error('incomplete bars');collectBars(s,b.bars,now);
 }catch{s.note='IEX bars unavailable; no new entries.';row.bars={code:'bars_unavailable',actual:s.bars.length,expected:w.m-start};block('bars_unavailable','IEX bar request failed or was incomplete.');await storage.put(key,s);return}
 const eligible=contiguous(s,now)&&spreadBps(q)<=10;
 row.bars={code:contiguous(s,now)?'complete':'bar_gap',actual:s.bars.length,expected:w.m-start};
 const gate=()=>row.bars.code==='bar_gap'?['bar_gap','Completed IEX bars are missing from the opening window.']:['spread_wide','Quote spread exceeds 10 bps.'];
 const freshNow=()=>io.get===get?Date.now():now;
 const entryAllowed=()=>usableQuote(q,freshNow())&&central(freshNow()).date===s.date&&central(freshNow()).m<end-1;
 const diagnostics={};
 const sig=eligible?stockSignals(s.bars,diagnostics):{};
 const candidates=[];
 for(const p of s.portfolios){
  if(p.id==='none'||p.id==='ai'||exited.has(p.id))continue;
  if(p.position){set(p,'position_open','Position held; stop and target not triggered.');continue}
  if(p.trades.length>=3){set(p,'trade_cap','Three closed trades reached.');continue}
  if(p.cash<capital-1){set(p,'cash_gate','Working cash below $49.');continue}
  if(!eligible){set(p,...gate());continue}
  const id=p.id==='regimeReserve'?'regime':p.id,x=sig[id];
  if(!x){set(p,...signalReason(id,diagnostics[id]));continue}
  p.signals++;p.last='Long signal';
  set(p,'signal_pending','Long signal; awaiting second fresh quote.');
  candidates.push({p,x});
 }
 if(candidates.length){
  try{const result=await io.get(env,'/v2/stocks/SPY/quotes/latest?feed=iex'),at=freshNow(),nq=result.quote;
   if(usableQuote(nq,at)&&central(at).date===s.date&&central(at).m<end-1&&spreadBps(nq)<=10)for(const {p,x} of candidates){open(p,nq,at,x,sig.grid);set(p,p.position?'entry':'quantity_zero',p.position?'Long entry · '+p.position.signal:'Quantity rounded to zero.',p.position?{event:'entry'}:{})}
   else for(const {p} of candidates){p.last='Signal skipped: fresh quote unavailable';set(p,quoteIssue(nq,at,s.date,end-2)||'spread_wide','Long signal skipped: second quote did not meet entry gates.');}
  }catch{for(const {p} of candidates){p.last='Signal skipped: quote request failed';set(p,'quote_request_failed','Long signal skipped: second quote request failed.');}}
 }
 const p=s.portfolios.find(x=>x.id==='ai');
 if(p&&eligible&&s.bars.length>=5&&w.m%5===0&&s.aiAttempts<24&&!exited.has(p.id)&&(p.position||p.trades.length<3&&p.cash>=capital-1)&&entryAllowed()){
  const model=s.model; // immutable model selected at registration
  let decision=null;
  try{
   const input=features({symbol:'SPY',q,bars:s.bars,benchmark:s.bars,close:now+(end-w.m)*minute,budget:capital,shares:p.position?.qty||0,now});
   s.aiAttempts++;s.aiUnknown++;set(p,'ai_pending','AI request started; result not yet recorded.');await storage.put(key,s);
   const a=await io.ask(env,model,input);
   if(Number.isFinite(a.tokens?.cost)){s.aiCost+=a.tokens.cost;s.aiUnknown--;}
   p.last=a.side+': '+(a.reason||'AI unavailable');if(a.side==='buy'||a.side==='sell')p.signals++;
   decision={aiSide:a.side,aiReason:a.reason||'AI unavailable'};
   set(p,a.side==='hold'?'ai_hold':a.side==='error'?'ai_error':'ai_no_fill',p.last,decision);
   // Re-read only a fresh quote after inference. Never fill at the pre-AI quote.
   const latest=await io.get(env,'/v2/stocks/SPY/quotes/latest?feed=iex'),at=freshNow(),nq=latest.quote;
   if(usableQuote(nq,at)&&central(at).date===s.date&&central(at).m<end-1){
    if(p.position&&a.side==='sell'){close(p,nq,at,'AI sell');set(p,'exit','AI sell', {...decision,event:'exit'})}
    if(!p.position&&a.side==='buy'&&spreadBps(nq)<=10){open(p,nq,at,{stopTicks:12,targetTicks:24},s.bars[0].o*.00005);set(p,p.position?'entry':'quantity_zero',p.position?'AI buy':'Quantity rounded to zero.',{...decision,...(p.position?{event:'entry'}:{})})}
    else if(a.side==='buy'&&!p.position)set(p,'spread_wide','AI buy skipped: second quote spread exceeds 10 bps.',decision);
    else if(a.side==='buy'&&p.position||a.side==='sell'&&!p.position&&row.decisions[p.id].code!=='exit')set(p,'ai_position_gate','AI decision incompatible with current virtual position.',decision);
   }else if(a.side==='buy'||a.side==='sell')set(p,quoteIssue(nq,at,s.date,end-2)||'entry_window_ended','AI decision not filled: second quote failed freshness/window gate.',decision);
  }catch{p.last='AI or quote unavailable; no AI fill';set(p,decision?'quote_request_failed':'ai_error',p.last,decision||{})}
 }else if(p&&!exited.has(p.id)){
  if(!eligible)set(p,...gate());
  else if(s.bars.length<5)set(p,'ai_warmup','At least five completed bars required.');
  else if(w.m%5!==0)set(p,'ai_not_scheduled','AI evaluates every five minutes, not every minute.');
  else if(s.aiAttempts>=24)set(p,'ai_cap','24 AI attempts reached.');
  else if(!p.position&&p.trades.length>=3)set(p,'trade_cap','Three closed trades reached.');
  else if(!p.position&&p.cash<capital-1)set(p,'cash_gate','Working cash below $49.');
  else set(p,'quote_or_window_gate','AI request blocked by quote freshness or entry window.');
 }
 await storage.put(key,s);
}
function publicState(s){
 if(!s)return null;
 const {bars,...summary}=s;return {...summary,barsAvailable:bars.length,portfolios:s.portfolios.map(p=>{const equity=p.position?(['incomplete','canceled'].includes(s.status)?null:(p.lastMark??null)):p.cash+p.reserve;return {...p,equity,net:equity===null?null:equity-capital}})}
}
// Archive each previous terminal trial under its date before replacing it.
// Only derived trial results and recorded decisions; never raw bars or quotes.
const archivePrefix='stock-open-archive:',indexPrefix='stock-open-history:',historyPage=20;
const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
async function archiveBeforeReplace(storage,s){
 if(!s)return;
 if(active(s)||!validDate(s.date))throw Error('Cannot archive this trial.');
 const {lastQuote,lastQuoteAt,...record}=publicState(s);
 const archiveKey=archivePrefix+s.date,metaKey=indexPrefix+s.date;
 const existing=await storage.get(archiveKey);
 if(existing&&existing.registeredAt!==s.registeredAt)throw Error('Archived date conflict; current trial preserved.');
 if(!existing)await storage.put(archiveKey,record);
 await storage.put(metaKey,{date:s.date,status:s.status,registeredAt:s.registeredAt,journalMinutes:(s.journal||[]).filter(r=>r.phase==='session').length});
}
// Client sends its date, registration timestamp and row count. Always resend the
// final cached row: an interrupted/pending minute can finish after a status read.
function statusPayload(s,cursor,model){
 const study=publicState(s);
 if(!study)return {stockOpenVersion:1,journalHistoryVersion:1,model,study:null};
 const journal=study.journal||[];
 const offset=cursor&&cursor.date===s.date&&cursor.registeredAt===s.registeredAt&&Number.isInteger(cursor.count)&&cursor.count>=0&&cursor.count<=journal.length?Math.max(0,cursor.count-1):0;
 return {stockOpenVersion:1,journalHistoryVersion:1,model,study:{...study,journal:journal.slice(offset)},journalSync:{offset,total:journal.length}};
}
export async function stockOpen(obj,body,now=Date.now()){
 const storage=obj.ctx.storage,model=selectedModel(obj.env);
 if(body.action==='stockOpenStatus')return statusPayload(await storage.get(key),body.cursor,model);
 // Read-only historical requests never acquire the tick/registration lock.
 if(body.action==='stockOpenHistory'){
  if(Object.keys(body).some(k=>!['action','before'].includes(k))||body.before!==undefined&&!validDate(body.before))return {error:'Invalid history cursor.'};
  try{
   const records=[...((await storage.list({prefix:indexPrefix,reverse:true,limit:historyPage+1,...(body.before?{end:indexPrefix+body.before}:{})})).values())];
   const entries=records.slice(0,historyPage);
   return {stockOpenVersion:1,journalHistoryVersion:1,entries,nextBefore:records.length>historyPage?entries.at(-1).date:null};
  }catch{return {error:'Trial history unavailable.'}}
 }
 if(body.action==='stockOpenArchive'){
  if(Object.keys(body).some(k=>!['action','date'].includes(k))||!validDate(body.date))return {error:'Invalid archived trial date.'};
  try{const archive=await storage.get(archivePrefix+body.date);return archive?{stockOpenVersion:1,journalHistoryVersion:1,archive}:{error:'Archived trial not found.'};}
  catch{return {error:'Trial archive unavailable.'}}
 }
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
   // Verify the new registration first; archive failure refuses replacement.
   if(await storage.get(archivePrefix+study.date))throw Error('A trial is already archived for this date.');
   await archiveBeforeReplace(storage,s);
   await storage.put(key,study);return statusPayload(study,null,model);
  }
  if(body.action==='stockOpenCancel'){
   if(!active(s))throw Error('No active trial.');
   s.status='canceled';s.note='Canceled; remaining virtual positions are unresolved.';await storage.put(key,s);return statusPayload(s,null,model);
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
