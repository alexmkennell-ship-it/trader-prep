import {compare} from './lab-core.mjs';
const ny=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function wall(ms){
 const x=Object.fromEntries(ny.formatToParts(ms).map(p=>[p.type,p.value]));
 return {date:x.year+'-'+x.month+'-'+x.day,m:+x.hour*60+ +x.minute};
}
function minute(s){const [h,m]=s.split(':');return +h*60+ +m}
const dateAt=(ts,n)=>wall(ts+n*86400000).date;
const nowET=(ts)=>{const x=wall(ts);return x.date+' '+String(Math.floor(x.m/60)).padStart(2,'0')+':'+String(x.m%60).padStart(2,'0')};
async function read(env,url){
 if(!env.ALPACA_PAPER_KEY||!env.ALPACA_PAPER_SECRET)throw Error('Missing paper data credentials');
 const r=await fetch(url,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(12000),headers:{'APCA-API-KEY-ID':env.ALPACA_PAPER_KEY,'APCA-API-SECRET-KEY':env.ALPACA_PAPER_SECRET}});
 if(!r.ok)throw Error('Market data HTTP '+r.status);
 return r.json();
}
async function plan(env,ts){
 const today=wall(ts);
 const calendar=await read(env,'https://paper-api.alpaca.markets/v2/calendar?start='+dateAt(ts,-18)+'&end='+dateAt(ts,18));
 const sessions=calendar.map(x=>({date:x.date,open:minute(x.open),close:minute(x.close),bars:[]}))
 .filter(x=>x.open>=0&&x.close>x.open&&x.close<=1440).sort((a,b)=>a.date.localeCompare(b.date));
 const past=sessions.filter(s=>s.date<today.date||s.date===today.date&&today.m>=s.close+1).slice(-5);
 const next=sessions.filter(s=>s.date>today.date||s.date===today.date&&today.m<s.open).slice(0,5);
 if(past.length!==5||next.length!==5)throw Error('Incomplete exchange calendar');
 return {past,next,created:ts,updated:0};
}
async function collect(env,days,now){
 const start=days[0].date+'T00:00:00Z',end=new Date(Math.min(now-60000,Date.parse(days.at(-1).date)+86400000-1)).toISOString();
 const url='https://data.alpaca.markets/v2/stocks/GLD/bars?'+new URLSearchParams({timeframe:'5Min',feed:'iex',adjustment:'raw',limit:'10000',start,end,sort:'asc'});
 const result=await read(env,url);
 if(result.next_page_token||!Array.isArray(result.bars))throw Error('Incomplete market data');
 const current=wall(now-60000);
 for(const x of result.bars){
  const ms=Date.parse(x.t);if(!Number.isFinite(ms)||ms+360000>now)continue;
  const {date,m}=wall(ms),d=days.find(day=>day.date===date);
  if(!d||m<d.open||m>=d.close||m%5||x.v<=0||m<=(d.bars.at(-1)?.m??-1))continue;
  d.bars.push({m,t:nowET(ms),o:x.o,h:x.h,l:x.l,c:x.c,v:x.v,vw:x.vw});
 }
 for(const d of days)d.complete=current.date>d.date||current.date===d.date&&current.m>=d.close;
}
export async function advance(env,storage,ts){
 const state=await storage.get('gld1')||await plan(env,ts);
 if(state.paused)return state;
 let changed=false;
 if(!state.updated){
  await collect(env,state.past,ts);
  if(!state.past.every(d=>d.bars.length))throw Error('Historical bars missing');
  compare(state.past);changed=true;
 }
 const now=wall(ts);
 const pending=state.next.filter(d=>!d.complete&&(d.date<now.date||d.date===now.date&&now.m>=d.open+6));
 if(pending.length&&ts-state.updated>=240000){
  await collect(env,pending,ts);compare(state.next.filter(d=>d.bars.length));changed=true;
 }
 if(changed){state.updated=ts;await storage.put('gld1',state);console.log('Strategy Lab synced',state.past.map(d=>d.bars.length),state.next.map(d=>d.bars.length))}
 return state;
}
export async function lab(obj,action){
 const storage=obj.ctx.storage;
 if(action==='tick'&&obj.env.RUN_MODE==='OFF')return {};
 if(!obj.labJob){
  obj.labJob=advance(obj.env,storage,Date.now()).finally(()=>{obj.labJob=null});
 }
 let s,warning='';
 try{s=await obj.labJob}catch(e){
  s=await storage.get('gld1');
  warning=/^Market data HTTP \d+$/.test(e.message)?e.message:'Market data unavailable';
  console.warn('Strategy Lab',warning);
 }
 if(action==='tick')return {};
 if(!s)return {error:warning||'No comparison yet.'};
 const days=action==='labReplay'?s.past:s.next;
 const used=days.filter(d=>d.bars.length);
 return {symbol:'GLD',warning,updated:s.updated,first:days[0].date,last:days.at(-1).date,complete:days.filter(d=>d.complete).length,empty:days.filter(d=>d.complete&&!d.bars.length).length,...compare(used)};
}
