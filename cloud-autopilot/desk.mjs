import {campaignActions,campaignAdvance} from './mes-ai-campaign.mjs';
import {mesSchedulerName,mesLunaSchedulerName,mesScoreSchedulerName,mesScoreRepeatSchedulerName} from './mes-ai-scheduler.mjs';
import {scoreActions} from './mes-ai-score.mjs';
import {lunaActions} from './mes-ai-luna.mjs';
import {comparisonActions} from './mes-ai-comparison.mjs';
import {stockHistory,stockHistoryAction,stockHistoryCacheAction} from './stock-history.mjs';
import {collectionActions} from './research-collection.mjs';
import {stockOpen,stockOpenActions} from './stock-open.mjs';
import {selectedModel,responseOptions} from './ai-model.mjs';
import {protect,stream,disconnect} from './guard.mjs';
import {init,saveDip,usage,record,attempt,reconcile,sync,report} from './decisions.mjs';
import {lab} from './lab.mjs';
import {futuresLab,futuresObjectName,studyActions} from './futures.mjs';
import {discoveryActions} from './futures-discovery.mjs';
import {directorActions} from './futures-director.mjs';
import {directorActions as directorV2Actions} from './futures-director-v2.mjs';
import {forwardActions} from './research-forward.mjs';
import {researchPlanActions} from './research-plan.mjs';
import {researchAuditAction} from './research-audit.mjs';
const futuresActions=new Set([...campaignActions,campaignAdvance,...scoreActions,...lunaActions,...comparisonActions,...collectionActions,...forwardActions,...researchPlanActions,researchAuditAction,...directorV2Actions,...directorActions,...discoveryActions,...studyActions,'futuresStatus','futuresCacheConfigure','futuresQuote','futuresReplay','futuresRuns','futuresRunsExport','futuresRunCreate','futuresRunGet','futuresRunQuote','futuresRunSkip','futuresRunDelete','futuresBatchQuote','futuresBatchStep']);
import {strategy,entryEligible,spreadBps,features} from './strategy.mjs';
// Only this module handles the stock paper desk. Broker credentials stay here.
const origin='https://trader-prep.alexmkennell.workers.dev';
const paper='https://paper-api.alpaca.markets',data='https://data.alpaca.markets';
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
class DeskError extends Error {}
class EntrySkipped extends DeskError {}
class ProviderError extends DeskError {constructor(message,status){super(message);this.status=status}}
function requireThat(ok,msg){if(!ok)throw new DeskError(msg)}
function safe(e){return e instanceof DeskError?e.message:'Provider unavailable. Check recent orders and refresh.'}
function response(payload,status=200){
 return Response.json(payload,{status,headers:{'Cache-Control':'no-store','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'}});
}
// Delegated research credentials are signed server-side, expire after 24 hours,
// and are never accepted for paper-account, futures, AI or order actions.
const researchTTL=24*60*60*1000;
const researchScope=new Set([stockHistoryAction,stockHistoryCacheAction,'stockHistoryAccessCheck']);
const researchKey=token=>crypto.subtle.importKey('raw',new TextEncoder().encode('traderprep:stock-history:v1:'+token),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
const hex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
async function mintResearch(token,now=Date.now()){
 const expiresAt=now+researchTTL;
 const payload='research-v1.'+expiresAt+'.'+crypto.randomUUID();
 const signature=hex(await crypto.subtle.sign('HMAC',await researchKey(token),new TextEncoder().encode(payload)));
 return {researchAccessVersion:1,code:payload+'.'+signature,expiresAt,scope:'stock-history-only'};
}
async function verifyResearch(code,token,now=Date.now()){
 const m=/^(research-v1\.(\d{13})\.[0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(code);
 if(!m)return null;
 const end=Number(m[2]);if(end<=now||end>now+researchTTL)return null;
 const signature=Uint8Array.from(m[3].match(/../g),x=>parseInt(x,16));
 return await crypto.subtle.verify('HMAC',await researchKey(token),signature,new TextEncoder().encode(m[1]))?end:null;
}
export async function route(req,env){
 if(req.headers.get('Origin')!==origin||new URL(req.url).pathname!='/desk')return new Response(null,{status:404});
 if(req.method==='OPTIONS')return response({});
 const token=env.PAPER_DESK_TOKEN||'', auth=req.headers.get('Authorization')||'';
 if(req.method!=='POST'||token===env.OPENAI_API_KEY||token===env.ALPACA_PAPER_SECRET||token===env.ALPACA_PAPER_KEY||token===env.DATABENTO_API_KEY||token.length<32||auth.length>300||auth.length<39)return response({error:'Check your desk passcode and Cloudflare setup.'},401);
 const digest=s=>crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
 const [a,b]=await Promise.all([digest(auth),digest('Bearer '+token)]);
 const full=crypto.subtle.timingSafeEqual(a,b);
 const expiresAt=!full&&auth.startsWith('Bearer research-v1.')?await verifyResearch(auth.slice(7),token):null;
 if(!full&&!expiresAt)return response({error:auth.startsWith('Bearer research-v1.')?'Invalid or expired research passcode.':'Invalid desk passcode.'},401);
 const body=await req.text();
 if(body.length>1024)return response({error:'Request too large'},400);
 let action,parsed;
 try{parsed=JSON.parse(body);action=parsed?.action}catch{return response({error:'Invalid request'},400)}
 if(!full&&!researchScope.has(action))return response({error:'Research access is restricted to stock historical data.'},403);
 if(action==='stockHistoryAccessCheck')return response({researchAccessVersion:1,scope:full?'desk':'stock-history-only',expiresAt:full?null:expiresAt});
 if(action==='stockHistoryResearchAccess')return parsed.confirm===true?response(await mintResearch(token)):response({error:'Confirm the temporary research access first.'},400);
 if(action===campaignAdvance)return response({error:'Internal action'},404);
 if(action==='futuresDiscoveryTick')return response({error:'Internal action'},404);
 if(action==='futuresMESScoreRepeatAdvance'){const r=await env.AUTOPILOT.getByName(mesScoreRepeatSchedulerName).fetch('https://internal/mes-score-repeat-launch',{method:'POST'});return response(await r.json(),r.status)}
 if(action==='futuresMESScoreAdvance'){const r=await env.AUTOPILOT.getByName(mesScoreSchedulerName).fetch('https://internal/mes-score-launch',{method:'POST'});return response(await r.json(),r.status)}
 if(action==='futuresMESLunaAdvance'){const r=await env.AUTOPILOT.getByName(mesLunaSchedulerName).fetch('https://internal/mes-luna-launch',{method:'POST'});return response(await r.json(),r.status)}
 if(action==='futuresAIComparisonAdvance'){const r=await env.AUTOPILOT.getByName(mesSchedulerName).fetch('https://internal/mes-ai-launch',{method:'POST'});return response(await r.json(),r.status)}
 const dest=[stockHistoryAction,stockHistoryCacheAction].includes(action)?'stock-history-v1':stockOpenActions.has(action)?'stock-open-v1':futuresActions.has(action)?futuresObjectName:action==='labReplay'||action==='labForward'?'strategy-lab-v1':'singleton';
 return env.AUTOPILOT.getByName(dest).fetch('https://internal/desk',{method:'POST',body});
}
async function api(env,path,body,method=body?'POST':'GET'){
 const ai=path==='/v1/responses';
 const base=ai?'https://api.openai.com':path.startsWith('/v2/stocks/')?data:paper;
 const headers=ai?{Authorization:'Bearer '+env.OPENAI_API_KEY}:{'APCA-API-KEY-ID':env.ALPACA_PAPER_KEY,'APCA-API-SECRET-KEY':env.ALPACA_PAPER_SECRET};
 const r=await fetch(base+path,{headers:{...headers,'Content-Type':'application/json'},redirect:'manual',method,body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000)});
 if(!r.ok){
  // Treat these HTTP statuses as rejection evidence, not text-pattern matches.
  if(base===paper&&method==='POST'&&path==='/v2/orders'&&[400,403,422].includes(r.status))
   return {orderDeclined:true,stopDeclined:body?.type==='stop',status:'rejected',httpStatus:r.status};
  throw new ProviderError((ai?'OpenAI':base===paper?'Alpaca paper':'Alpaca data')+' returned '+r.status+'. Check credentials, permissions and orders.',r.status);
 }
 return r.status===204?null:r.json();
}
const active=s=>!!s.auto&&(s.auto.guard&&s.auto.bought|| (s.auto.manage&&s.auto.bought?s.auto.close:s.auto.until)>Date.now());
const enabled=e=>e.RUN_MODE==='STOCKS'&&e.PAPER_EXECUTE==='YES';
const risk={tradeMax:250,dailyBuyMax:250,dailyLossMax:25,defaultAmount:25};
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
function amount(x){requireThat(typeof x==='number'&&Number.isFinite(x)&&x>=1&&x<=risk.tradeMax&&Math.abs(x*100-Math.round(x*100))<1e-7,'Enter a dollar amount from $1 to $250.');return x}
function qtyValid(q){return typeof q==='number'&&Number.isFinite(q)&&q>0&&q<=250&&Math.abs(q*1e9-Math.round(q*1e9))<0.0001}
function dollarsToQty(budget,limit,asset){requireThat(asset.fractionable===true,'This asset is not eligible for fractional shares.');const qty=Math.floor(budget/limit*1e9)/1e9;requireThat(qtyValid(qty)&&qty*limit>=0.99,'Amount too small for this quote.');return qty}
function dayLoss(a){const equity=Number(a.equity),last=Number(a.last_equity);requireThat(Number.isFinite(equity)&&Number.isFinite(last)&&equity>=0&&last>0,'Account equity unavailable; new buys blocked.');return Math.max(0,last-equity)}
function daily(s,a){const day=today();if(s.riskDay?.day!==day||s.riskDay?.account!==a.id)s.riskDay={day,account:a.id,attempted:0};return s.riskDay}
function checkBuy(s,a,qty,limit){const cost=qty*limit;requireThat(dayLoss(a)<risk.dailyLossMax,'Daily loss threshold reached; new buys blocked.');requireThat(cost<=Math.min(risk.tradeMax,Number(a.cash),Number(a.buying_power)),'Exceeds $250 trade cap or available paper cash.');requireThat(daily(s,a).attempted+cost<=risk.dailyBuyMax+1e-8,'Daily buy cap reached.');return cost}
function sellQty(p,budget,limit){const available=Number(p?.qty_available??p?.qty);requireThat(Number.isFinite(available)&&available>0,'No available long shares to sell.');const q=budget==null?available:Math.min(available,Math.floor(budget/limit*1e9)/1e9);requireThat(qtyValid(q),'Sell quantity exceeds supported precision or limit.');return q}

function validateSymbol(x){requireThat(typeof x==='string'&&/^[A-Z]{1,5}$/.test(x),'Enter a stock ticker of 1–5 letters.')}
function entryCheck(q){if(!entryEligible(q))throw new EntrySkipped('Entry filter · quote stale or spread above 20 bps');}
function price(q,side){
 const age=Date.now()-Date.parse(q?.t);
 requireThat(age>=0&&age<60000&&Number.isFinite(q.ap)&&Number.isFinite(q.bp)&&q.bp>=1&&q.ap>=q.bp&&q.ap/q.bp<=1.02,'Quote unavailable, stale or spread exceeds 2%.');
 return Number((side==='buy'?q.ap:q.bp).toFixed(2));
}
async function readPaperAccount(env){
 requireThat(env.ALPACA_PAPER_KEY&&env.ALPACA_PAPER_SECRET,'Missing Alpaca paper credentials.');
 const a=await api(env,'/v2/account');
 requireThat(typeof a.id==='string'&&uuid.test(a.id),'Paper account UUID unavailable.');
 return a;
}
async function account(env){
 const a=await readPaperAccount(env);
 requireThat(a.status==='ACTIVE'&&!a.trading_blocked&&!a.account_blocked,'Paper account unavailable.');
 requireThat(env.ALPACA_PAPER_ACCOUNT_ID,'Configure the dedicated paper account UUID.');
 requireThat(a.id===env.ALPACA_PAPER_ACCOUNT_ID,'Paper account mismatch.');
 return a;
}
async function snapshot(env,symbol,filteredEntry=false){
 validateSymbol(symbol);
 const [a,clock,asset,positions,orders,tick]=await Promise.all([
 account(env),api(env,'/v2/clock'),api(env,'/v2/assets/'+symbol),api(env,'/v2/positions'),
 api(env,'/v2/orders?status=open&limit=500'),api(env,'/v2/stocks/'+symbol+'/quotes/latest?feed=iex')]);
 requireThat(clock.is_open&&Date.parse(clock.next_close)>Date.now(),'Wait for regular market hours.');
 requireThat(asset.class==='us_equity'&&asset.tradable&&asset.status==='active'&&asset.symbol===symbol,'Choose a tradable US stock.');
 requireThat(!orders.length,'Wait for open orders or cancel them first.');
 const p=positions.find(x=>x.symbol===symbol);
 requireThat(!p||p.side==='long','Short positions are unsupported.');
 if(!filteredEntry)price(tick.quote,'buy');
 else requireThat(tick.quote&&Number.isFinite(tick.quote.bp)&&Number.isFinite(tick.quote.ap)&&tick.quote.bp>=1&&tick.quote.ap>=tick.quote.bp,'Quote unavailable.');
 return {a,p,q:tick.quote,positions,asset,close:Date.parse(clock.next_close)};
}
async function propose(env,symbol,snap,budget=25){
 requireThat(env.OPENAI_API_KEY,'Missing OpenAI secret.');
 const {p,q}=snap,now=Date.now();
 const query='?timeframe=1Min&sort=desc&limit=35&feed=iex&end='+encodeURIComponent(new Date(Math.floor(now/60000)*60000-1).toISOString());
 const [bars,benchmark]=await Promise.all([api(env,'/v2/stocks/'+symbol+'/bars'+query),symbol==='SPY'?Promise.resolve(null):api(env,'/v2/stocks/SPY/bars'+query).catch(()=>null)]);
 let input;
 try{input=features({symbol,q,bars:bars.bars,benchmark:symbol==='SPY'?bars.bars:benchmark?.bars,close:snap.close,budget,shares:Number(p?.qty||0),now})}
 catch{throw new EntrySkipped('Entry filter · need recent completed regular-session IEX minute bars.')}
 const system='Paper stock simulation only. Compare completed minute OHLCV bars, rolling 30-minute VWAP if available, price range, spread cost, minutes to close and SPY context if available. Missing features are unknown, never invent them. Prefer hold unless evidence supports an entry after estimated spread cost. Avoid chasing a move or assuming a rising price will continue. Choose buy when flat, sell only an existing long, or hold. Give a short factual reason, no forecasts.';
 const model=selectedModel(env);
 const sampling=responseOptions(model,{legacyTemperature:true});
 const promptMeta={system,requestedModel:model,temperature:sampling.temperature??null,
  ...(sampling.reasoning?{reasoningEffort:sampling.reasoning.effort}:{})};
 let result;
 try{result=await api(env,'/v1/responses',{model,...sampling,store:false,max_output_tokens:240,
 input:[{role:'system',content:system},{role:'user',content:JSON.stringify(input)}],
 text:{format:{type:'json_schema',name:'paper',strict:true,schema:{type:'object',additionalProperties:false,properties:{side:{type:'string',enum:['buy','sell','hold']},reason:{type:'string'}},required:['side','reason']}}}})}
 catch(e){e.strategyInput=input;e.promptMeta=promptMeta;throw e}
 const tokens=usage(result,model);
 let choice;
 try{choice=JSON.parse(result.output?.flatMap(o=>o.content||[]).find(c=>c.type==='output_text')?.text||'{}')}catch{}
 const context={usage:tokens,strategyInput:input,promptVersion:2,promptMeta};
 if(result.status!=='completed'||!['buy','sell','hold'].includes(choice?.side)||typeof choice.reason!=='string')
  return {side:'error',reason:'AI response unavailable.',...context};
 if(choice.side==='buy'&&p||choice.side==='sell'&&!(Number(p?.qty_available??p?.qty)>0))
  return {side:'hold',reason:'Position outside the long-only AI limits.',proposed:choice.side,originalReason:choice.reason.slice(0,220),...context};
 return {side:choice.side,reason:choice.reason.slice(0,220),...context};
}
function logDecision(db,snap,symbol,idea,source,budget){
 try{return record(db,snap,symbol,idea,source,budget)}
 catch{console.error('Decision journal write failed');return crypto.randomUUID()}
}
async function evaluate(obj,snap,symbol,budget,source){
 let idea;
 try{idea=await propose(obj.env,symbol,snap,budget)}
 catch(e){if(!(e instanceof EntrySkipped)||source!=='AI Autopilot')logDecision(obj.ctx.storage.sql,snap,symbol,{side:'error',reason:safe(e),strategyInput:e.strategyInput,promptVersion:2,promptMeta:e.promptMeta},source,budget);throw e}
 const id=logDecision(obj.ctx.storage.sql,snap,symbol,idea,source,budget);
 requireThat(idea.side!=='error','AI unavailable.');
 return {...idea,id};
}
function logFill(db,accountId,order){
 try{reconcile(db,accountId,order)}catch{console.error('Journal fill check failed')}
}
async function submit(env,storage,s,ticket,auto=false){
 const {symbol,side,qty,limit,id,reason}=ticket;
 if(s.lateWatch?.length)await scanLate(env,storage,s);
 requireThat(!s.lateAlert?.length&&!s.lateWatchError&&(!s.lateWatch?.length||Date.now()-s.lateScanAt<60000),'Late order surveillance requires review.');
 requireThat(enabled(env)&&ticket.until>Date.now(),'Ticket expired or trading disabled.');
 const {a,p,q,positions,asset,close:snapClose}=await snapshot(env,symbol,auto&&side==='buy'&&s.auto?.strategyVersion===1);
 requireThat(ticket.account===a.id,'Account changed.');
 if(auto&&side==='buy'&&s.auto?.strategyVersion===1)entryCheck(q);
 const mark=price(q,side);
 if(auto&&side==='buy'&&s.auto?.strategyVersion===1){if(Math.abs(q.ap/limit-1)*10000>strategy.maxEntryDriftBps)throw new EntrySkipped('Entry filter · quote moved more than 20 bps');}
 requireThat(['buy','sell'].includes(side)&&qtyValid(qty)&&(Number.isInteger(qty)||asset.fractionable===true)&&Number.isFinite(limit)&&limit>=1&&Math.abs(mark/limit-1)<=.02,'Quote changed. Review a new ticket.');
 if(auto&&side==='buy')requireThat(active(s)&&Date.now()<s.auto.until&&(!s.auto.manage||Date.now()<snapClose-300000),'Entry window has ended.');
 if(auto&&side==='sell'&&s.auto?.manage)requireThat(+p?.qty===qty&&qty<=s.auto.maxQty,'Position changed. Review account.');
 if(side==='buy'){checkBuy(s,a,qty,limit);if(auto)requireThat(qty*limit<=(s.auto?.budget??250)+1e-8,'Exceeds session budget.');}
 else requireThat(Number(p?.qty_available??p?.qty)>=qty,'Only available long shares can be sold.');
 if(auto)requireThat(active(s)&&s.auto.account===a.id&&positions.length<=(p?1:0)&&(side==='buy'?!p:Number(p?.qty)>0&&s.auto.bought),'Autopilot stopped or exposure changed.');
 requireThat(!s.pending&&ticket.until>Date.now()&&!s.stopped,'Stopped or order pending.');
 const client_order_id='tpd-'+id;
 s.pending=client_order_id;
 s.pendingOrder={ref:client_order_id,account:a.id,symbol,side,qty,auto,at:Date.now(),phase:'prepared',beforeQty:Number(p?.qty||0)};
 if(side==='buy')daily(s,a).attempted+=qty*limit;
 if(auto){
  s.auto.count++;
  if(side==='buy'){

   s.auto.placed=Date.now();s.auto.bought=true;s.auto.buyRef=client_order_id;s.auto.maxQty=qty;s.auto.entryQuote={bid:q.bp,ask:q.ap,at:q.t,spreadBps:spreadBps(q)};
  }
 }
 s.notes=[{symbol,side,qty,limit,reason,at:Date.now(),client_order_id},...s.notes].slice(0,100);
 await storage.put('desk',s);
 if(s.stopped||auto&&(!active(s)||side==='buy'&&Date.now()>=s.auto.until)){s.pending=null;s.pendingOrder=null;if(auto&&side==='buy'&&s.auto?.buyRef===client_order_id)s.auto=null;await storage.put('desk',s);throw new DeskError('Stopped. Before order submission.');}
 try{attempt(storage.sql,{...ticket,executionQuote:{bid:q.bp,ask:q.ap,at:q.t,spreadBps:spreadBps(q),indicative:true,feed:'IEX'}},p)}catch{console.error('Journal submission write failed')}
 s.pendingOrder.phase='dispatching';await storage.put('desk',s);
 if(s.stopped){s.pending=null;s.pendingOrder=null;if(auto&&side==='buy'&&s.auto?.buyRef===client_order_id)s.auto=null;await storage.put('desk',s);throw new DeskError('Stopped. Before order submission.')}
 const order=await api(env,'/v2/orders',{symbol,side,qty:qty.toFixed(9).replace(/0+$/,'').replace(/\.$/,''),limit_price:limit.toFixed(2),type:'limit',time_in_force:'day',client_order_id});
 if(order?.orderDeclined){
  // A duplicate-ID rejection might still refer to an existing order.
  s.pendingOrder.phase='rejected';await storage.put('desk',s);
  s.notice=await reconcilePending(env,storage,s);
  await storage.put('desk',s);throw new DeskError('Broker rejected order. '+s.notice);
 }
 // A successful HTTP response with missing identity is still ambiguous.
 requireThat(uuid.test(order?.id)&&order.client_order_id===client_order_id&&order.symbol===symbol&&order.side===side&&Math.abs(+order.qty-qty)<1e-9,'Order response unverified. Reconcile before retrying.');
 logFill(storage.sql,a.id,order);
 if(auto&&side==='buy'&&s.auto?.manage)s.auto.buyId=order.id;
 s.pending=null;s.pendingOrder=null;await storage.put('desk',s);
 return {message:order.status+' · '+symbol+' · Check order history for fills.'};
}
// A broker-confirmed absence is never recorded as a canceled or filled order.
async function missingEvidence(read,expected){
 const [open,history,positions]=await Promise.all([
  read('/v2/orders?status=open&limit=500'),
  read('/v2/orders?status=all&limit=500&after='+encodeURIComponent(new Date(expected.at-60000).toISOString())),
  read('/v2/positions')]);
 requireThat([open,history,positions].every(Array.isArray)&&open.length<500&&history.length<500,'Incomplete broker evidence.');
 const found=[...open,...history].find(o=>o.client_order_id===expected.ref);
 if(found)return {order:found};
 const p=positions.find(p=>p.symbol===expected.symbol);
 const qty=p?Number(p.qty):0;
 return {absent:!open.length&&Number.isFinite(expected.beforeQty)&&Math.abs(qty-expected.beforeQty)<1e-9&&(!p||p.side==='long'),flat:!open.length&&!positions.length,blocked:open.length?'An open broker order blocks recovery; resolve it in Alpaca.':'Broker position differs from the expected quantity.'};
}
async function resolveMissing(read,expected,{operator=false}={}){
 let order;
 try{order=await read('/v2/orders:by_client_order_id?client_order_id='+encodeURIComponent(expected.ref))}
 catch(e){if(!(e instanceof ProviderError&&e.status===404))throw e}
 if(order)return {order};
 const result=await missingEvidence(read,expected);
 if(result.order)return result;
 if(!result.absent&&!result.flat){expected.missingCount=0;expected.lastMissingAt=0;expected.blocked=result.blocked;return {waiting:true}}
 expected.blocked=null;
 const now=Date.now();
 if(result.absent&&(expected.phase==='prepared'||expected.phase==='rejected'))return {absent:true};
 // True timeouts cannot be safely declared absent solely from API snapshots.
 if(now-expected.at>=60000&&now-(expected.lastMissingAt||0)>=15000){
  expected.missingCount=(expected.missingCount||0)+1;expected.lastMissingAt=now;
 }
 if(operator&&expected.missingCount>=3)return {absent:true};
 return {waiting:true};
}
// Keep retired potentially dispatched IDs across sessions and restarts. Never
// silently expire them or submit/cancel an order from this read-only watcher.
function rememberAbsent(s,intent){
 if(intent.phase==='prepared'||intent.phase==='rejected')return;
 const watches=s.lateWatch??=[];
 if(!watches.some(x=>x.ref===intent.ref))watches.push({ref:intent.ref,account:intent.account,symbol:intent.symbol,side:intent.side,qty:intent.qty,at:Date.now(),submittedAt:intent.at});
}
async function scanLate(env,storage,s){
 if(!s.lateWatch?.length)return;
 const now=Date.now();
 if(Number.isFinite(s.lateScanAt)&&now-s.lateScanAt<60000)return;
 // Persist the attempt timestamp before any provider request, including failures.
 s.lateScanAt=now;await storage.put('desk',s);
 try{
  const a=await account(env);
  requireThat(s.lateWatch.every(w=>w.account===a.id),'Watched account changed.');
  // Legacy watches lack submittedAt: query from before their retirement by a day.
  // If history is truncated, never infer absence from an incomplete response.
  const earliest=s.lateWatch.reduce((min,w)=>Math.min(min,Number.isFinite(w.submittedAt)?w.submittedAt:w.at-86400000),Infinity);
  requireThat(Number.isFinite(earliest),'Invalid watch timestamp.');
  const orders=await api(env,'/v2/orders?status=all&limit=500&after='+encodeURIComponent(new Date(earliest-60000).toISOString()));
  requireThat(Array.isArray(orders),'Incomplete late order history.');
  const byRef=new Map(orders.map(o=>[o.client_order_id,o]));
  const refs=[];
  for(const w of s.lateWatch){
   const o=byRef.get(w.ref);if(!o)continue;
   requireThat(uuid.test(o.id)&&o.symbol===w.symbol&&o.side===w.side&&Math.abs(+o.qty-+w.qty)<1e-9,'Late order identity unverified.');
   logFill(storage.sql,a.id,o);refs.push(w.ref);
  }
  if(refs.length){s.lateAlert=[...new Set([...(s.lateAlert||[]),...refs])];s.stopped=true;s.ticket=null;if(s.auto&&!s.auto.bought)s.auto=null;}
  s.lateWatchError=orders.length>=500;s.lateWatchReason=s.lateWatchError?'Order history reached 500 results; completeness cannot be verified.':null;
 }catch{s.lateWatchError=true;s.lateWatchReason='Late-order scan failed or returned inconsistent data.'}
 await storage.put('desk',s);
}
async function reconcilePending(env,storage,s,operator=false){
 if(!s.pending)return 'No unresolved submission.';
 const a=await account(env),ref=s.pending;
 const expected=s.pendingOrder||s.notes.find(n=>n.client_order_id===ref);
 requireThat(expected&&(!expected.account||expected.account===a.id),'Pending order identity unverified. Check Alpaca.');
 if(!expected.ref)expected.ref=ref;
 if(!Number.isFinite(expected.at))expected.at=Date.now();
 const result=await resolveMissing(path=>api(env,path),expected,{operator});
 if(result.waiting){s.pendingOrder=expected;await storage.put('desk',s);return 'Order not found yet. Submission remains locked; verify with Alpaca. No retry.'}
 if(result.absent){
  rememberAbsent(s,expected);
  if(expected.phase==='rejected')logFill(storage.sql,a.id,{client_order_id:ref,symbol:expected.symbol,side:expected.side,status:'rejected',filled_qty:'0'});
  s.pending=null;s.pendingOrder=null;
  if(s.auto?.buyRef===ref&&!s.auto.entry)s.auto=null;
  s.stopped=true;s.ticket=null;
  await storage.put('desk',s);
  return 'Unsubmitted or broker-confirmed absent order released. No automatic buy retry.';
 }
 const order=result.order;
 requireThat(order?.client_order_id===ref&&uuid.test(order.id)&&order.symbol===expected.symbol&&order.side===expected.side&&Math.abs(+order.qty-+expected.qty)<1e-9,'Pending order identity unverified. Check Alpaca.');
 logFill(storage.sql,a.id,order);
 if(s.auto?.buyRef===ref)s.auto.buyId=order.id;
 s.pending=null;s.pendingOrder=null;await storage.put('desk',s);
 return 'Order identity reconciled · '+order.status+'. Verify position and fills.';
}
function monitoring(obj,s){
 const g=s?.auto,now=Date.now();
 return {at:now,lastEngineTick:obj.lastEngineTick??null,lastGuardCheck:obj.lastGuardCheck??null,
 lastQuote:g?.guard&&Number.isFinite(g.stamp)?g.stamp:null,stream:!!obj.feed?.live&&now-obj.feed.last<15000,
 protection:g?.guard?{stop:g.unverified?'unverified':g.stopState||null,floor:g.floor??null,trail:g.trail??null,high:g.high??null,dip:g.dip??null,bid:g.bid??null,entry:g.entry??null,exit:g.exit??null}:null};
}
async function guardTick(obj,s,operatorRef=null){
 const {env,ctx}=obj,storage=ctx.storage,g=s.auto;
 if(!g.entry&&s.pendingOrder?.ref===g.buyRef)g.buyIntent=s.pendingOrder;
 const current=()=>s.auto===g&&enabled(env)&&env.ALPACA_PAPER_ACCOUNT_ID===g.account;
 const save=()=>storage.put('desk',s);
 const schedule=ms=>storage.setAlarm(Date.now()+ms);
 if(!current()){g.unverified=true;disconnect(obj);s.notice='Protection paused · verify orders, position and account.';await save();return {}}
 const wake=urgent=>{
  if(!current())return;
  if(urgent){
   if(!obj.exitWake){obj.exitWake=true;ctx.waitUntil(schedule(50).finally(()=>{obj.exitWake=false}))}
  }else ctx.waitUntil(save());
 };
 try{
  g.unverified=false;
  const msg=await protect(g,{
   account:()=>account(env),read:path=>api(env,path),current,save,
   resolve:async expected=>{const result=await resolveMissing(path=>api(env,path),expected,{operator:operatorRef===expected.ref});if(result.absent)rememberAbsent(s,expected);if(result.absent&&expected.phase==='rejected')logFill(storage.sql,g.account,{client_order_id:expected.ref,symbol:expected.symbol,side:expected.side,status:'rejected',filled_qty:'0'});await save();return result},
   post:body=>api(env,'/v2/orders',body),cancel:id=>api(env,'/v2/orders/'+id,null,'DELETE'),
   loss:a=>dayLoss(a)>=risk.dailyLossMax,
   watch:()=>{if(ctx.waitUntil&&!g.exit)ctx.waitUntil(stream(obj,g,current,wake))},
   log:o=>{logFill(storage.sql,g.account,o);if(o.client_order_id===s.pending){s.pending=null;s.pendingOrder=null}},
   note:(a,p,reason,qty,type)=>{
    const id=logDecision(storage.sql,{a,p,q:{bp:g.bid||+p.current_price,ap:g.ask||+p.current_price},close:g.close},
      g.symbol,{side:'sell',reason},type==='stop'?'Broker stop':'Managed exit',g.budget);
    try{attempt(storage.sql,{account:a.id,id,qty,limit:null,orderType:type,stopPrice:type==='stop'?g.floor:null,executionQuote:type==='market'&&g.stamp&&Date.now()-g.stamp<=15000?{bid:g.bid,ask:g.ask,at:new Date(g.stamp).toISOString(),indicative:true}:null},p)}catch{}
    s.notes=[{symbol:g.symbol,side:'sell',qty,reason,at:Date.now(),client_order_id:'tpd-'+id},...s.notes].slice(0,100);
    return id;
   }
  });
  obj.lastGuardCheck=Date.now();
  if(s.auto===g){
   s.notice=msg;
   if(g.finished){if(s.pending===g.buyRef){s.pending=null;s.pendingOrder=null}s.auto=null;disconnect(obj)}
  }
 }catch{
  if(s.auto===g){s.notice='URGENT · Protection or order unverified. Check Alpaca now. Retrying checks.';g.unverified=true}
 }
 try{saveDip(storage.sql,g)}catch{console.warn("Dip journal unavailable")}
 if(s.auto===g&&g.exit)disconnect(obj);
 await save();
 if(current())await schedule(g.marketClosed||g.awaitingBroker||Date.now()>=g.close?60000:g.unverified?5000:g.exit&&!g.exitRef?2000:g.exitRef||!g.stopRef||g.stopState!=='new'?2000:12000);
 else if(s.lateWatch?.length)await schedule(60000);
 return {};
}
async function run(obj,body,tick){
 const env=obj.env,storage=obj.ctx.storage;
 const s=await (obj.deskReady??=storage.get('desk').then(value=>value||{notes:[]}));
 const save=()=>storage.put('desk',s);
 const {action,symbol}=body;
 if(tick&&s.lateWatch?.length&&!(s.auto?.guard&&s.auto.bought)){await scanLate(env,storage,s);await storage.setAlarm(Date.now()+60000)}
 if(action==='stop'){
  try{saveDip(storage.sql,s.auto)}catch{}
  s.stopped=true;s.ticket=null;
  if(s.auto?.guard&&s.auto.bought){
   s.auto.entryClosed=true;s.notice='New entries stopped. Existing entry/order and exit protection remain managed.';
   await save();await storage.setAlarm(Date.now()+1500);return {message:s.notice};
  }
  disconnect(obj);s.auto=null;s.notice='New entries stopped. Manual and legacy orders require review.';await save();
  return {message:s.notice};
 }
 if(action==='retryExit'){
  requireThat(body.confirm===true&&body.account===env.ALPACA_PAPER_ACCOUNT_ID&&enabled(env),'Confirm the dedicated enabled paper account.');
  const g=s.auto,a=await account(env);
  requireThat(g?.guard&&g.account===a.id&&g.symbol===body.symbol&&g.entry>0&&g.exit&&(g.exitAttempts||0)>=3&&!s.pending&&!g.awaitingBroker&&!g.stopRef&&!g.exitRef,'No eligible resolved exit to retry.');
  const [positions,open,clock]=await Promise.all([api(env,'/v2/positions'),api(env,'/v2/orders?status=open&limit=500'),api(env,'/v2/clock')]);
  const remaining=+(g.qty-(g.closedSells||[]).reduce((n,o)=>n+o.filled,0)).toFixed(9);
  requireThat(remaining>0&&Array.isArray(open)&&!open.length&&positions.length===1&&positions[0].symbol===g.symbol&&positions[0].side==='long'&&Math.abs(+positions[0].qty-remaining)<1e-9&&Number(positions[0].qty_available??positions[0].qty)>=remaining&&clock.is_open&&Date.parse(clock.next_close)>Date.now(),'Verify remaining shares and open market before retrying.');
  // Exactly one additional market attempt; never reset an unresolved identity.
  g.exitAttempts=2;g.entryClosed=true;await save();await guardTick(obj,s);return {message:s.notice};
 }
 if(action==='releaseFlat'){
  requireThat(body.confirm===true&&body.account===env.ALPACA_PAPER_ACCOUNT_ID,'Confirm the dedicated account and flat-session release.');
  const a=await account(env),g=s.auto;
  requireThat((g?.guard&&g.account===a.id||!g&&s.lateAlert?.length)&&!s.pending&&!g?.awaitingBroker,'Resolve unknown submissions first.');
  const [positions,open]=await Promise.all([api(env,'/v2/positions'),api(env,'/v2/orders?status=open&limit=500')]);
  requireThat(Array.isArray(positions)&&Array.isArray(open)&&!positions.length&&!open.length,'Account must be flat with no open orders.');
  for(const ref of [g?.buyRef,g?.stopRef,g?.exitRef,...(s.lateAlert||[])].filter(Boolean)){
   const o=await api(env,'/v2/orders:by_client_order_id?client_order_id='+encodeURIComponent(ref));
   requireThat(o.client_order_id===ref&&o.symbol===(s.lateWatch?.find(w=>w.ref===ref)?.symbol||g?.symbol)&&['filled','canceled','expired','rejected'].includes(o.status),'An order is not terminal.');logFill(storage.sql,a.id,o);
  }
  const [positionsAgain,openAgain]=await Promise.all([api(env,'/v2/positions'),api(env,'/v2/orders?status=open&limit=500')]);
  requireThat(Array.isArray(positionsAgain)&&Array.isArray(openAgain)&&!positionsAgain.length&&!openAgain.length,'Account changed during release.');
  disconnect(obj);s.auto=null;s.stopped=true;s.ticket=null;s.lateWatch=(s.lateWatch||[]).filter(w=>!(s.lateAlert||[]).includes(w.ref));s.lateAlert=[];if(!s.lateWatch.length){s.lateWatchError=false;s.lateScanAt=null}s.notice='Operator released verified flat session. No order sent.';await save();return {message:s.notice};
 }
 if(action==='reconcile'){
  const operator=body.brokerConfirmedAbsent===true;
  if(operator)requireThat(body.confirm===true&&body.account===env.ALPACA_PAPER_ACCOUNT_ID,'Confirm the account and broker finding.');
  if(s.auto?.guard&&s.auto.bought){
   if(operator)requireThat(typeof body.ref==='string'&&body.ref===s.auto.awaitingBroker?.ref,'Order reference changed. Refresh and verify the exact order.');
   await guardTick(obj,s,operator?body.ref:null);return {message:s.notice};
  }
  if(operator)requireThat(typeof body.ref==='string'&&body.ref===s.pending,'Order reference changed. Refresh and verify the exact order.');
  const message=await reconcilePending(env,storage,s,operator);if(s.lateWatch?.length)await storage.setAlarm(Date.now()+60000);return {message};
 }
 if(tick&&s.pending&&!(s.auto?.guard&&s.auto.bought)){
  try{s.notice=await reconcilePending(env,storage,s)}catch{s.notice='Unresolved submission · verify in Alpaca.'}
  await save();if(s.pending)return {};
 }
 if(tick&&!active(s)){
  if(s.auto){disconnect(obj);s.notice=s.auto.bought?'Market session ended. Check positions and fills.':'Entry window ended.';s.auto=null;await save()}
  return {};
 }
 if(tick&&s.auto?.guard&&s.auto.bought){await guardTick(obj,s);if(s.lateWatch?.length)await scanLate(env,storage,s);return {}}
 if(tick&&s.auto?.budget===undefined){s.auto=null;s.notice='Previous session stopped by fractional upgrade. Review positions and start a new session.';await save();return {}}
 if(tick&&(!enabled(env)||s.pending)){s.auto=null;s.notice='Stopped. Check configuration and pending orders.';await save();return {}}
 if(action==='status'){
  const meta={deskVersion:71,strategyVersion:1,strategy,recoveryVersion:1,monitorVersion:1,monitor:monitoring(obj,s),guardVersion:1,fractionalVersion:1,risk,enabled:enabled(env),auto:active(s)?s.auto:null,notes:s.notes,pending:s.pending,notice:s.notice,lateAlert:s.lateAlert||[],lateWatchCount:s.lateWatch?.length||0,lateWatchError:!!s.lateWatchError,lateWatchReason:s.lateWatchError?s.lateWatchReason:null,retryExitEligible:!!(s.auto?.guard&&s.auto.entry>0&&s.auto.exit&&(s.auto.exitAttempts||0)>=3&&!s.pending&&!s.auto.awaitingBroker&&!s.auto.stopRef&&!s.auto.exitRef),recovery:s.auto?.awaitingBroker||s.pending?{ref:s.auto?.awaitingBroker?.ref||s.pending,checks:s.auto?.awaitingBroker?.missingCount||s.pendingOrder?.missingCount||0,blocked:s.auto?.awaitingBroker?.blocked||s.pendingOrder?.blocked||null}:null};
  if(meta.auto?.guard){
   const g=s.auto;
   meta.protection={dip:g.dip,existing:!!g.existing,bought:g.bought,entry:g.entry,floor:g.floor,stop:g.unverified?'unverified':g.stopState,high:g.high,trail:g.trail,
    stream:!!obj.feed?.live&&Date.now()-obj.feed.last<15000,stamp:g.stamp,exit:g.exit};
  }
  if(meta.auto)meta.auto={symbol:s.auto.symbol,strategyVersion:s.auto.strategyVersion??0,holdUntil:s.auto.holdUntil??null,fillAt:s.auto.fillAt??null,until:s.auto.until,close:s.auto.close,managing:!!(s.auto.manage&&s.auto.bought&&(s.auto.entryClosed||Date.now()>=s.auto.until)),count:s.auto.count,budget:s.auto.budget??25};
  try{
   const a=await readPaperAccount(env);
   meta.paperAccountId=a.id;
   meta.accountIdStatus=!env.ALPACA_PAPER_ACCOUNT_ID?'missing':env.ALPACA_PAPER_ACCOUNT_ID===a.id?'matched':'mismatch';
   if(meta.accountIdStatus==='mismatch')return {fractionalVersion:1,risk,enabled:false,paperAccountId:a.id,accountIdStatus:'mismatch',warning:'Paper account mismatch. Copy the authenticated UUID below into Cloudflare.'};
   requireThat(a.status==='ACTIVE'&&!a.trading_blocked&&!a.account_blocked,'Paper account unavailable.');
   const [positions,orders,clock]=await Promise.all([api(env,'/v2/positions'),api(env,'/v2/orders?status=all&limit=50'),api(env,'/v2/clock').catch(()=>null)]);
   if(typeof clock?.is_open==='boolean'){
    const at=Date.parse(clock.timestamp),next=Date.parse(clock.is_open?clock.next_close:clock.next_open);
    if(Number.isFinite(at)&&Number.isFinite(next)&&next>at&&Math.abs(Date.now()-at)<45000)meta.market={open:clock.is_open,at,next};
   }
   const list=orders.map(o=>({symbol:o.symbol,side:o.side,qty:o.qty,filled:o.filled_qty,type:o.type,price:o.filled_avg_price||o.limit_price||o.stop_price,status:o.status,at:Date.parse(o.created_at),id:o.id,client_order_id:o.client_order_id}));
   let journalRealized=null;
   try{const rows=[...storage.sql.exec("SELECT count(pnl) n, sum(pnl) net FROM decisions WHERE account=? AND fillday=?",a.id,today())];if(rows.length)journalRealized={count:Number(rows[0].n),pnl:Number(rows[0].net??0)};}catch{}
   return {...meta,...(s.lateAlert?.length||s.lateWatchError?{warning:s.lateAlert?.length?'URGENT · Previously absent order appeared. Check Alpaca; new entries locked.':'Late-order surveillance unavailable; new entries locked.'}:{}),accountAsOf:Date.now(),journalRealized,riskUsed:s.riskDay?.day===today()&&s.riskDay?.account===a.id?s.riskDay.attempted:0,lossUsed:Number.isFinite(+a.equity)&&Number.isFinite(+a.last_equity)?Math.max(0,+a.last_equity-+a.equity):null,equity:a.equity,cash:a.cash,power:a.buying_power,day:a.equity-a.last_equity,positions:positions.map(p=>({symbol:p.symbol,side:p.side,qty:p.qty,entry:p.avg_entry_price,last:p.current_price,pnl:p.unrealized_pl})),orders:list};
  }catch(e){return {...meta,warning:safe(e)}}
 }
 if(action==='cancel'){
  requireThat(!active(s),'Stop Autopilot before canceling a managed order.');
  requireThat(enabled(env),'Stock trading is locked.');
  await account(env);
  requireThat(uuid.test(body.id),'Invalid order.');
  const o=await api(env,'/v2/orders/'+body.id);
  requireThat(o.client_order_id?.startsWith('tpd-'),'Only desk orders can be canceled.');
  await api(env,'/v2/orders/'+body.id,null,'DELETE');return {message:'Cancel requested. Check order status.'};
 }
 requireThat(enabled(env)&&!s.pending,'Stock paper trading is locked or an order needs review.');
 if(action!=='protectExisting')requireThat(!s.lateAlert?.length&&!s.lateWatchError,'Late order surveillance requires review.');
 if(tick){
  const auto=s.auto;
  const deadline=auto.manage&&auto.bought&&Date.now()>=auto.until;
  const closing=auto.manage&&Date.now()>=auto.close-300000;
  if(!deadline&&!closing&&auto.next>Date.now())return {};
  auto.next=Date.now()+290000;await save();
  let entrySnap,entryIdea;
  try{
   requireThat(env.ALPACA_PAPER_ACCOUNT_ID===auto.account&&auto.count<2,'Session limit reached.');
   if(auto.manage&&auto.bought){
    requireThat(uuid.test(auto.buyId),'Verify buy order ID.');
    const order=await api(env,'/v2/orders/'+auto.buyId);
    requireThat(order.id===auto.buyId&&order.client_order_id===auto.buyRef&&order.symbol===auto.symbol&&order.side==='buy','Review the original buy.');
    if(!['filled','expired','canceled','rejected'].includes(order.status)){
     if((deadline||closing)&&order.status!=='pending_cancel'&&uuid.test(order.id)){
      await account(env);
      if(s.stopped||auto!==s.auto)return {};
      await api(env,'/v2/orders/'+order.id,null,'DELETE');
     }
     s.notice='Waiting for buy order status.';await save();return {};
    }
    auto.filled=+order.filled_qty;
    if(!auto.filled){s.auto=null;s.notice='Buy ended without a fill.';await save();return {}}
   }
   const snap=await snapshot(env,auto.symbol,auto.strategyVersion===1&&!auto.bought);entrySnap=snap;
   if(auto.manage&&auto.bought)requireThat(+snap.p?.qty===auto.filled&&+snap.p.avg_entry_price>0,'Position changed. Review account.');
   requireThat(snap.positions.length===(auto.bought?1:0)&&(!auto.bought||Number(snap.p?.qty)>0),'Unexpected position. Review account.');
   const budget=auto.budget??25;
   if(!auto.bought)requireThat(dayLoss(snap.a)<risk.dailyLossMax&&daily(s,snap.a).attempted<risk.dailyBuyMax,'Daily risk threshold reached.');
   let idea;
   if(closing||deadline){
    const bid=snap.q.bp,entry=Number(snap.p.avg_entry_price);
    auto.high=Math.max(auto.high||0,bid);
    const exit=closing?'Market close buffer':bid<=entry?'At or below entry':bid<=auto.high*.995?'0.5% trailing exit':'';
    idea=exit?{side:'sell',reason:exit}:{side:'hold',reason:'Exit only · trailing bid peak $'+auto.high.toFixed(2)};
    idea.id=logDecision(storage.sql,snap,auto.symbol,idea,'Trailing exit',budget);
   }else if(!auto.bought&&auto.strategyVersion===1&&!entryEligible(snap.q)){
    idea={side:'hold',reason:'Entry filter · quote stale or spread above 20 bps'};idea.id=logDecision(storage.sql,snap,auto.symbol,idea,'Entry filter',budget);
   }else idea=await evaluate(obj,snap,auto.symbol,budget,'AI Autopilot');
   if(!active(s)||auto!==s.auto)return {};
   entryIdea=idea;
   s.notice=idea.side+' · '+idea.reason;
   if(idea.side!=='hold'){const limit=price(snap.q,idea.side);const qty=idea.side==='buy'?dollarsToQty(budget,limit,snap.asset):sellQty(snap.p,null,limit);await submit(env,storage,s,{...idea,account:auto.account,symbol:auto.symbol,qty,limit,id:idea.id,until:Date.now()+20000},true);}
   if(auto.guard&&auto.bought&&s.auto===auto)return guardTick(obj,s);
   if(auto.count>=2){s.auto=null;s.notice+=' · Sell submitted. Verify fill in Orders.'}
  }catch(e){
   if(auto!==s.auto)return {};
   if(auto.guard&&auto.bought){s.notice='Entry status uncertain. Checking Alpaca.';await save();return guardTick(obj,s)}
   if(e instanceof EntrySkipped&&auto.strategyVersion===1&&!auto.bought&&!s.pending&&!s.stopped&&active(s)){
    s.notice=e.message+' · next scheduled check';
    if(entrySnap)logDecision(storage.sql,entrySnap,auto.symbol,{side:'hold',reason:e.message,relatedDecision:entryIdea?.id},'Entry filter',auto.budget);
    await save();return {};
   }
   if(auto.manage&&auto.bought&&auto.count===1&&!s.pending&&active(s)&&
      (!(e instanceof DeskError)||/^(Quote unavailable|Alpaca data|Alpaca paper|OpenAI|AI unavailable)/.test(e.message))){
    auto.next=0;s.notice='Retrying position check · '+safe(e);
   }else{s.auto=null;s.notice='Paused · '+safe(e)}
  }
  await save();return {};
 }
 requireThat(!active(s),'Stop Autopilot first.');
 if(action==='protectExisting'){
  requireThat(body.guardVersion===1&&body.confirm===true&&uuid.test(body.account)&&body.account===env.ALPACA_PAPER_ACCOUNT_ID,'Confirm the dedicated paper account first.');
  s.stopped=false;s.ticket=null;
  const snap=await snapshot(env,symbol),p=snap.p;
  requireThat(!s.stopped&&snap.a.id===body.account&&snap.positions.length===1&&p?.side==='long','Position or account changed.');
  const qty=Number(p.qty),entry=Number(p.avg_entry_price);
  requireThat(qtyValid(qty)&&qty===body.qty&&entry===body.entry&&Number.isFinite(entry)&&entry>=1&&entry*qty<=risk.tradeMax+1e-7&&
   Number(p.qty_available??p.qty)===qty&&(Number.isInteger(qty)||snap.asset.fractionable===true),'Check shares, entry and $250 cost cap.');
  requireThat(snap.close>Date.now()+300000,'Too close to market close.');
  s.auto={guard:true,manage:true,bought:true,existing:true,symbol,qty,entry,account:snap.a.id,budget:qty*entry,
    floor:Math.floor(entry*99+1e-8)/100,count:1,until:Math.min(Date.now()+1800000,snap.close-300000),close:snap.close};
  s.notice='Verifying existing shares. No new buys.';await save();
  if(s.auto?.guard&&s.auto.bought)await guardTick(obj,s);
  return {message:s.notice};
 }
 if(action==='confirm'){
  const t=s.ticket;
  requireThat(t&&t.id===body.id&&t.fractionalVersion===1,'Ticket consumed, expired or from an older version. Review a new ticket.');
  s.ticket=null;await save();return submit(env,storage,s,t);
 }
 requireThat(['review','assist','start'].includes(action),'Unknown action.');
 s.ticket=null;s.stopped=false;
 const snap=await snapshot(env,symbol);
 requireThat(!s.stopped,'Stopped.');
 if(action==='start'){
  requireThat(body.confirm===true,'Confirm the paper session first.');
  requireThat(env.ALPACA_PAPER_ACCOUNT_ID===snap.a.id,'Configure the dedicated paper account UUID.');
  requireThat(env.OPENAI_API_KEY,'Missing OpenAI secret.');
  requireThat(!snap.positions.length,'Close existing paper positions before starting.');
  const budget=amount(body.amount??risk.defaultAmount);
  const limit=price(snap.q,'buy'),qty=dollarsToQty(budget,limit,snap.asset);checkBuy(s,snap.a,qty,limit);
  requireThat(body.guardVersion===1&&body.manageExit===true&&body.strategyVersion===1,'Refresh TraderPrep to confirm protected paper trading and V71 strategy.');
  requireThat(entryEligible(snap.q),'Autopilot entry quote stale or spread above 20 bps.');
  const manage=true;
  const until=manage?Math.min(Date.now()+1800000,snap.close-300000):Date.now()+1800000;
  requireThat(until>Date.now(),'Too close to market close.');
  s.auto={guard:true,symbol,budget,manage,strategyVersion:1,close:snap.close,until,next:0,count:0,account:snap.a.id,bought:false};
  s.notice='Waiting for next scheduled check.';await save();return {message:'30-minute entry window started. Hold review runs from fill.'};
 }
 const budget=body.amount!==undefined||action==='assist'?amount(body.amount??risk.defaultAmount):null;
 const idea=action==='assist'?await evaluate(obj,snap,symbol,budget,'AI Assist'):{side:body.side,reason:'Manual ticket'};
 requireThat(!s.stopped,'Stopped.');
 if(idea.side==='hold')return {message:'Hold · '+idea.reason};
 requireThat(['buy','sell'].includes(idea.side),'Choose buy or sell.');
 const limit=price(snap.q,idea.side);
 const qty=budget!==null?(idea.side==='buy'?dollarsToQty(budget,limit,snap.asset):sellQty(snap.p,action==='assist'||body.sellAll===true?null:budget,limit)):body.qty;
 requireThat(qtyValid(qty)&&(budget!==null||Number.isInteger(qty)&&qty<=10)&&(Number.isInteger(qty)||snap.asset.fractionable===true),'Invalid share quantity or asset not fractionable.');
 if(idea.side==='buy')checkBuy(s,snap.a,qty,limit);
 else requireThat(+(snap.p?.qty_available??snap.p?.qty)>=qty,'No available shares to sell.');
 const id=idea.id||logDecision(storage.sql,snap,symbol,idea,'Manual',budget);
 const ticket={...idea,symbol,qty,limit,id,until:Date.now()+30000,fractionalVersion:1};
 s.ticket={...ticket,account:snap.a.id};await save();return {ticket};
}
export async function handle(obj,req,tick=false){
 let body={};
 if(!tick)try{body=await req.json();if(!body?.action)throw Error()}catch{return response({error:'Invalid request.'},400)}
 if([stockHistoryAction,stockHistoryCacheAction].includes(body.action)){const result=await stockHistory(obj,body);return response(result,result.error?400:200);}
 if(stockOpenActions.has(body.action)){const result=await stockOpen(obj,body);return response(result,result.error?400:200);}
 if(futuresActions.has(body.action)){
  const result=await futuresLab(obj,body);return response(result,result.error?400:200);
 }
 if(body.action==='labReplay'||body.action==='labForward'){
  const result=await lab(obj,body.action);
  return response(result,result.error?503:200);
 }
 const db=obj.ctx.storage.sql;
 if(!obj.journalReady){
  try{init(db);obj.journalReady=true}catch{console.error('Decision journal unavailable')}
 }
 if(body.action==='decisions'){
  try{
   const a=await account(obj.env);
   return response(report(db,a.id,body));
  }catch(e){return response({error:e instanceof DeskError?safe(e):'Journal unavailable. Check date or try again.'},400)}
 }
 if(tick&&obj.journalReady&&uuid.test(obj.env.ALPACA_PAPER_ACCOUNT_ID)&&!obj.syncing&&obj.ctx.waitUntil){
  const id=obj.env.ALPACA_PAPER_ACCOUNT_ID;
  obj.syncing=sync(db,id,path=>api(obj.env,path)).catch(()=>console.warn('Journal sync deferred')).finally(()=>{obj.syncing=null});
  obj.ctx.waitUntil(obj.syncing);
 }
 const emergency=body.action==='stop';
 if(tick)obj.lastEngineTick=Date.now();
 // Read-only heartbeat path: never wait for the trade mutex or mutate persisted trade state.
 if(body.action==='status'&&obj.deskBusy){
  const state=obj.deskReady?await obj.deskReady:null;
  const safeState=state?.auto?.account===obj.env.ALPACA_PAPER_ACCOUNT_ID?state:null;
  return response({deskVersion:71,strategyVersion:1,monitorVersion:1,partial:true,monitor:monitoring(obj,safeState),warning:'Trading engine busy; account figures are from the last full refresh.'});
 }
 if(body.action==='status'){
  // Status does not own the execution mutex. A concurrent mutation can make the
  // snapshot stale; mark it partial rather than authorizing controls from it.
  const generation=obj.tradeGeneration||0;
  const result=await run(obj,body,false);
  if(obj.deskBusy||(obj.tradeGeneration||0)!==generation){
   const state=await obj.deskReady;
   return response({deskVersion:71,strategyVersion:1,monitorVersion:1,partial:true,monitor:monitoring(obj,state?.auto?.account===obj.env.ALPACA_PAPER_ACCOUNT_ID?state:null),warning:'Trade state changed during refresh. Account snapshot not updated.'});
  }
  return response(result);
 }
 if(tick&&obj.deskBusy){
  if((await obj.deskReady)?.auto?.guard)await obj.ctx.storage.setAlarm(Date.now()+1500);
  return response({});
 }
 if(!emergency&&obj.deskBusy)return response({error:'Desk busy. Try again.'},409);
 obj.tradeGeneration=(obj.tradeGeneration||0)+1;
 if(!emergency)obj.deskBusy=true;
 try{return response(await run(obj,body,tick))}
 catch(e){return response({error:safe(e)},400)}
 finally{obj.tradeGeneration=(obj.tradeGeneration||0)+1;if(!emergency)obj.deskBusy=false;const state=await obj.deskReady;if(state?.lateWatch?.length&&!state.auto){try{await obj.ctx.storage.setAlarm(Date.now()+60000)}catch{console.warn('Late-order alarm unavailable')}}}
}

