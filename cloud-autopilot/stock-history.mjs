// Research-only Alpaca historical data. No order, AI, or paid data endpoints.
export const stockHistoryAction='stockHistoryWeek';
export const stockHistoryCacheAction='stockHistoryCacheWeek';
export const stockHistorySymbols=['SPY','QQQ','IWM','NVDA','AAPL','TSLA'];
const DAY=86400000,MAX_NEW_WEEKS=60,MIN_DATE=Date.UTC(2016,0,1);
const tz=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const day=ms=>new Date(ms).toISOString().slice(0,10);
function date(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error('Invalid history week.');const t=Date.parse(v+'T00:00:00Z');if(!Number.isFinite(t)||day(t)!==v)throw Error('Invalid history week.');return t}
function wall(ms){const p=Object.fromEntries(tz.formatToParts(ms).map(x=>[x.type,x.value]));return {date:p.year+'-'+p.month+'-'+p.day,m:+p.hour*60+ +p.minute}}
export function stockHistoryRequest(body,now=Date.now()){
 if(![stockHistoryAction,stockHistoryCacheAction].includes(body?.action)||body.historyVersion!==1||body.confirm!==true||!stockHistorySymbols.includes(body.symbol)||!['iex','sip'].includes(body.feed))throw Error('Unsupported research symbol, feed or version.');
 const start=date(body.week),end=start+7*DAY;
 if(start<MIN_DATE||new Date(start).getUTCDay()!==1||end>now-15*60000)throw Error('Choose a completed Monday–Sunday week since 2016.');
 return {cacheOnly:body.action===stockHistoryCacheAction,symbol:body.symbol,feed:body.feed,week:body.week,start,end,key:'stock-history:v1:'+body.symbol+':'+body.feed+':'+body.week};
}
async function get(env,url,fetcher){
 if(!env.ALPACA_PAPER_KEY||!env.ALPACA_PAPER_SECRET)throw Error('Alpaca data credentials unavailable.');
 const r=await fetcher(url,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(12000),headers:{'APCA-API-KEY-ID':env.ALPACA_PAPER_KEY,'APCA-API-SECRET-KEY':env.ALPACA_PAPER_SECRET}});
 if(!r.ok)throw Error('Alpaca historical data HTTP '+r.status+'. No alternative feed was requested.');
 return r.json();
}
function validateCalendar(raw,q){
 if(!Array.isArray(raw)||raw.length>5)throw Error('Invalid market calendar.');
 const expected=[];for(const x of raw){const t=date(x.date);if(t<q.start||t>=q.end||x.open!=='09:30'||typeof x.close!=='string'||!/^\d{2}:\d{2}$/.test(x.close)||x.close<'11:30'||x.close>'16:00'||expected.includes(x.date))throw Error('Invalid market calendar.');expected.push(x.date)}return expected.sort();
}
function normalize(raw,q,expected){
 const seen=new Set(),counts=new Map(expected.map(d=>[d,0])),bars=[];
 for(const x of raw){const time=Date.parse(x.t);if(!Number.isFinite(time)||time%60000||time<q.start||time>=q.end||seen.has(time)||![x.o,x.h,x.l,x.c].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0)||x.h<Math.max(x.o,x.l,x.c)||x.l>Math.min(x.o,x.c))throw Error('Invalid or duplicate Alpaca bar.');seen.add(time);
 const w=wall(time);if(w.m<570||w.m>=690)continue;if(!counts.has(w.date))throw Error('Unexpected opening bar outside market calendar.');counts.set(w.date,counts.get(w.date)+1);bars.push({time,o:x.o,h:x.h,l:x.l,c:x.c});}
 bars.sort((a,b)=>a.time-b.time);return {bars,coverage:[...counts].map(([date,count])=>({date,count,complete:count===120}))};
}
export async function fetchStockHistory(env,q,fetcher=fetch){
 const calendar=await get(env,'https://paper-api.alpaca.markets/v2/calendar?'+new URLSearchParams({start:q.week,end:day(q.end-DAY)}),fetcher);
 const expected=validateCalendar(calendar,q);
 const raw=[];let token=null;const seenTokens=new Set();
 for(let i=0;i<2;i++){
  const p=new URLSearchParams({timeframe:'1Min',feed:q.feed,adjustment:'raw',limit:'10000',start:new Date(q.start).toISOString(),end:new Date(q.end-1).toISOString(),sort:'asc'});if(token)p.set('page_token',token);
  const r=await get(env,'https://data.alpaca.markets/v2/stocks/'+q.symbol+'/bars?'+p,fetcher);
  if(!Array.isArray(r.bars)||r.bars.length>10000)throw Error('Incomplete Alpaca bars response.');
  raw.push(...r.bars);token=r.next_page_token;
  if(token==null||token===''){token=null;break}if(typeof token!=='string'||token.length>500||seenTokens.has(token))throw Error('Invalid Alpaca pagination.');seenTokens.add(token);
 }
 if(token!==null)throw Error('History pagination limit exceeded. No partial results cached.');
 const {bars,coverage}=normalize(raw,q,expected);
 return {historyVersion:1,symbol:q.symbol,feed:q.feed,week:q.week,adjustment:'raw',source:'alpaca',bars,coverage};
}
export async function stockHistory(obj,body,{now=Date.now(),fetcher=fetch}={}){
 let q;try{q=stockHistoryRequest(body,now)}catch(e){return {error:e.message}}
 if(obj.stockHistoryBusy)return {error:'Historical download already running. Retry after it completes.'};
 obj.stockHistoryBusy=true;
 try{
  const storage=obj.ctx.storage,hit=await storage.get(q.key);
  if(hit&&hit.historyVersion===1&&hit.symbol===q.symbol&&hit.feed===q.feed&&hit.week===q.week)return {...hit,cached:true};
  if(q.cacheOnly)return {error:'Requested week is not cached. Discovery stopped without a market-data call.'};
  const key='stock-history:budget:'+day(now),n=await storage.get(key)||0;
  if(!Number.isInteger(n)||n<0||n>=MAX_NEW_WEEKS)return {error:'Daily new-history limit reached (60 weeks). Cached weeks remain available.'};
  // Reserve before requesting; failures count and are not retried automatically.
  await storage.put(key,n+1);
  const value=await fetchStockHistory(obj.env,q,fetcher);
  // Keep missing-coverage weeks visible; never fabricate or silently complete them.
  await storage.put(q.key,value);
  return {...value,cached:false};
 }catch(e){return {error:/^(Alpaca|Invalid|Incomplete|History|Unexpected)/.test(e.message)?e.message:'Historical data unavailable. No orders were requested.'}}
 finally{obj.stockHistoryBusy=false}
}
