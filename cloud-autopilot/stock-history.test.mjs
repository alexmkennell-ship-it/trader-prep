import test from 'node:test';
import assert from 'node:assert/strict';
import {stockHistoryRequest,fetchStockHistory,stockHistory,stockHistoryAction} from './stock-history.mjs';
const now=Date.parse('2026-12-26T12:00:00Z'),week='2026-12-14',body={action:stockHistoryAction,historyVersion:1,confirm:true,symbol:'SPY',feed:'iex',week},env={ALPACA_PAPER_KEY:'mock-key',ALPACA_PAPER_SECRET:'mock-secret'};
const bar=(t,o=100)=>({t:new Date(t).toISOString(),o,h:o+1,l:o-1,c:o+.1,v:100});
const bars=Array.from({length:120},(_,i)=>bar(Date.parse(week+'T14:30:00Z')+i*60000));
const calendar=[{date:week,open:'09:30',close:'16:00'},{date:'2026-12-15',open:'09:30',close:'16:00'}];
const res=x=>Response.json(x);
function mock({pages=[{bars,next_page_token:null}],cal=calendar}={}){
 const calls=[];const fetcher=async(url,opts)=>{calls.push({url,opts});if(url.startsWith('https://paper-api.alpaca.markets/v2/calendar?'))return res(cal);assert.ok(url.startsWith('https://data.alpaca.markets/v2/stocks/SPY/bars?'));return res(pages.shift())};return {calls,fetcher}
}
const storage=()=>{const m=new Map();return {m,get:async k=>m.get(k),put:async(k,v)=>m.set(k,v)}};
test('only known symbols, feeds and completed weeks; malformed dates rejected',()=>{
 assert.equal(stockHistoryRequest(body,now).week,week);assert.equal(stockHistoryRequest({...body,symbol:'IWM'},now).symbol,'IWM');
 for(const override of [{symbol:'../../orders'},{feed:'opra'},{week:'2026-12-21'},{week:'2026-12-13'},{week:'2026-02-30'},{historyVersion:2},{confirm:false}])assert.throws(()=>stockHistoryRequest({...body,...override},now));
});
test('fetch market calendar and paginated opening bars; explicitly disclose missing session',async()=>{
 const q=stockHistoryRequest(body,now),m=mock({pages:[{bars:bars.slice(0,60),next_page_token:'p2'},{bars:bars.slice(60),next_page_token:null}]});
 const r=await fetchStockHistory(env,q,m.fetcher);assert.equal(r.bars.length,120);assert.deepEqual(r.coverage,[{date:week,count:120,complete:true},{date:'2026-12-15',count:0,complete:false}]);assert.equal(m.calls.length,3);
 for(const c of m.calls){assert.equal(c.opts.method,'GET');assert.equal(c.opts.redirect,'manual');assert.equal(c.opts.headers['APCA-API-KEY-ID'],'mock-key');assert.doesNotMatch(c.url,/orders|openai/)}
 const url=new URL(m.calls[1].url);assert.equal(url.searchParams.get('feed'),'iex');assert.equal(url.searchParams.get('timeframe'),'1Min');assert.equal(new URL(m.calls[2].url).searchParams.get('page_token'),'p2');
});
test('invalid OHLC, duplicate, unexpected calendar date and excess pagination fail closed',async()=>{
 const q=stockHistoryRequest(body,now);
 for(const pages of [[{bars:[bars[0],bars[0]]}],[{bars:[{...bars[0],h:1}]}],[{bars:[bar(Date.parse('2026-12-16T14:30Z'))]}],[{bars:[],next_page_token:'a'},{bars:[],next_page_token:'b'}]])await assert.rejects(fetchStockHistory(env,q,mock({pages}).fetcher));
});
test('cache hits do not make provider requests; IEX and SIP never share cache',async()=>{
 const s=storage(),obj={ctx:{storage:s},env},m=mock();
 const r=await stockHistory(obj,body,{now,fetcher:m.fetcher});assert.equal(r.cached,false);assert.equal(m.calls.length,2);
 const cached=await stockHistory(obj,body,{now,fetcher:()=>assert.fail('network on cache hit')});assert.equal(cached.cached,true);
 const sip=mock();const r2=await stockHistory(obj,{...body,feed:'sip'},{now,fetcher:sip.fetcher});assert.equal(r2.feed,'sip');assert.equal(r2.cached,false);assert.equal(new URL(sip.calls[1].url).searchParams.get('feed'),'sip');
});
test('provider denial, quota and concurrent attempts stop without order or fallback',async()=>{
 const s=storage(),obj={ctx:{storage:s},env};let calls=0;const bad=async()=>{calls++;return new Response('',{status:403})};
 const r=await stockHistory(obj,body,{now,fetcher:bad});assert.match(r.error,/403/);assert.equal(calls,1);
 assert.equal(s.m.get('stock-history:budget:2026-12-26'),1);assert.equal(s.m.size,1);
 s.m.set('stock-history:budget:2026-12-26',60);assert.match((await stockHistory(obj,body,{now,fetcher:bad})).error,/limit reached/);assert.equal(calls,1);
 obj.stockHistoryBusy=true;assert.match((await stockHistory(obj,body,{now,fetcher:bad})).error,/already running/);
});
test('desk route authenticates before forwarding exclusively to isolated historical object',async t=>{
 const {route,handle}=await import('./desk.mjs'),{timingSafeEqual}=await import('node:crypto'),previous=crypto.subtle.timingSafeEqual;
 crypto.subtle.timingSafeEqual=(a,b)=>timingSafeEqual(Buffer.from(a),Buffer.from(b));t.after(()=>{if(previous)crypto.subtle.timingSafeEqual=previous;else delete crypto.subtle.timingSafeEqual});
 const token='test-stock-history-token-not-a-real-secret-1234567890',origin='https://trader-prep.alexmkennell.workers.dev';let calls=0;
 const e={PAPER_DESK_TOKEN:token,AUTOPILOT:{getByName(name){assert.equal(name,'stock-history-v1');return {fetch:async(url,opt)=>{calls++;assert.equal(url,'https://internal/desk');assert.deepEqual(JSON.parse(opt.body),body);return Response.json({ok:true})}}}}};
 const req=authorization=>new Request('https://test/desk',{method:'POST',headers:{origin,authorization},body:JSON.stringify(body)});
 assert.equal((await route(req('Bearer incorrect-test-token-not-a-real-secret-1234567890'),e)).status,401);assert.equal(calls,0);
 assert.equal((await route(req('Bearer '+token),e)).status,200);assert.equal(calls,1);
 const r=await handle({ctx:{storage:{get:async()=>assert.fail('invalid request accessed storage')}},env},new Request('https://internal/desk',{method:'POST',body:JSON.stringify({...body,confirm:false})}));assert.equal(r.status,400);
});
test('redirect is rejected without following or sending credentials to another host',async()=>{
 const q=stockHistoryRequest(body,now);let requests=0;
 const fetcher=async(url,opt)=>{requests++;assert.equal(opt.redirect,'manual');assert.ok(url.startsWith('https://paper-api.alpaca.markets/'));return new Response(null,{status:302,headers:{Location:'https://example.invalid'}})};
 await assert.rejects(fetchStockHistory(env,q,fetcher),/302/);assert.equal(requests,1);
});
test('cache-only action refuses a miss without spending a request or writing quota',async()=>{
 const s=storage(),obj={ctx:{storage:s},env},only={...body,action:'stockHistoryCacheWeek'};
 const result=await stockHistory(obj,only,{now,fetcher:()=>assert.fail('no provider request on cache-only miss')});assert.match(result.error,/not cached/);assert.equal(s.m.size,0);
 const m=mock();assert.equal((await stockHistory(obj,body,{now,fetcher:m.fetcher})).cached,false);
 const hit=await stockHistory(obj,only,{now,fetcher:()=>assert.fail('no provider request on cache hit')});assert.equal(hit.cached,true);assert.equal(m.calls.length,2);
});
test('delegated 24-hour research secret is restricted to stock history; forged and rotated tokens fail',async t=>{
 const {route}=await import('./desk.mjs'),{timingSafeEqual}=await import('node:crypto'),previous=crypto.subtle.timingSafeEqual;
 crypto.subtle.timingSafeEqual=(a,b)=>timingSafeEqual(Buffer.from(a),Buffer.from(b));t.after(()=>{if(previous)crypto.subtle.timingSafeEqual=previous;else delete crypto.subtle.timingSafeEqual});
 const token='test-desk-not-real-long-random-secret-12345',origin='https://trader-prep.alexmkennell.workers.dev';
 let forwarded=[];
 const e={PAPER_DESK_TOKEN:token,AUTOPILOT:{getByName:name=>({fetch:async(url,opts)=>{forwarded.push([name,JSON.parse(opts.body).action]);return Response.json({ok:true})}})}};
 const call=(code,action,extra={},env=e)=>route(new Request('https://test/desk',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+code},body:JSON.stringify({action,...extra})}),env);
 assert.equal((await call(token,'stockHistoryResearchAccess')).status,400);
 const mint=await call(token,'stockHistoryResearchAccess',{confirm:true});assert.equal(mint.status,200);
 const access=await mint.json();assert.match(access.code,/^research-v1\./);assert.equal(access.scope,'stock-history-only');assert.ok(access.expiresAt>Date.now()&&access.expiresAt<=Date.now()+86400000);
 assert.equal((await call(access.code,'stockHistoryAccessCheck')).status,200);
 for(const action of ['refresh','confirm','start','stop','futuresStatus','labReplay','stockOpenStatus','stockHistoryResearchAccess','unknown'])assert.equal((await call(access.code,action)).status,403,action);
 assert.equal(forwarded.length,0);
 for(const action of ['stockHistoryWeek','stockHistoryCacheWeek'])assert.equal((await call(access.code,action)).status,200);
 assert.deepEqual(forwarded,[['stock-history-v1','stockHistoryWeek'],['stock-history-v1','stockHistoryCacheWeek']]);
 const fake=access.code.slice(0,-1)+(access.code.endsWith('0')?'1':'0');assert.equal((await call(fake,'stockHistoryWeek')).status,401);
 assert.equal((await call(access.code,'stockHistoryWeek',{}, {...e,PAPER_DESK_TOKEN:token+'rotated'})).status,401);
 const expired=access.code.replace(/\.\d{13}\./,'.1000000000000.');assert.equal((await call(expired,'stockHistoryWeek')).status,401);
 assert.equal(forwarded.length,2);
});
