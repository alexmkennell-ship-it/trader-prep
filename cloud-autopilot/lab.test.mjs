import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compare} from './lab-core.mjs';
import {advance} from './lab.mjs';
const bars=Array.from({length:21},(_,i)=>{
 const c=i<10?99:i<16?100:i<18?101:100.3;
 return {m:570+i*5,t:'2026-12-01 '+String(570+i*5),o:i<10?99:100,h:c+.01,l:Math.min(c,100)-.01,c,v:i===10?200:100};
});
const run=(n,close=960)=>compare([{open:570,close,bars:bars.slice(0,n)}]);
test('common capital, subsequent opens, costs and no lookahead',()=>{
 const full=run(21),prefix=run(16);
 for(const b of full.books){
  assert.equal(b.curve[0],25);
  assert.deepEqual(b.curve.slice(0,17),prefix.books[b.id].curve);
 }
 const b=full.books[2];assert.equal(b.fills[0].time,bars[11].t);
 assert.equal(b.fills[0].price,100.05);
 assert.equal(b.fills[1].time,bars[19].t);
 assert.match(b.fills[1].reason,/trailing/);
 assert.equal(run(18,660).books[2].fills[1].reason,'Scheduled session exit');
 assert.throws(()=>compare([{open:570,close:960,bars:[bars[0],bars[0]]}]));
});
test('only calendar and GLD reads, frozen replay, closed bars only',async()=>{
 const dates=[7,8,9,10,11,14,15,16,17,18].map(n=>'2026-12-'+String(n).padStart(2,'0'));
 let saved;
 const store={get:async()=>structuredClone(saved),put:async(k,v)=>{saved=structuredClone(v)}};
 const env={ALPACA_PAPER_KEY:'a',ALPACA_PAPER_SECRET:'b'};
 global.fetch=async(url,opt)=>{
  assert.equal(opt.method,'GET');
  if(url.startsWith('https://paper-api.alpaca.markets/v2/calendar?'))return Response.json(dates.map(date=>({date,open:'09:30',close:'16:00'})));
  assert.ok(url.startsWith('https://data.alpaca.markets/v2/stocks/GLD/bars?'));
  return Response.json({bars:dates.flatMap(d=>['30','35'].map(m=>({...bars[0],t:d+'T14:'+m+':00Z'})))});
 };
 const first=await advance(env,store,Date.parse('2026-12-12T12:00Z'));
 const next=await advance(env,store,Date.parse('2026-12-14T14:36Z'));
 assert.deepEqual(first.past,next.past);assert.equal(next.next[0].bars.length,1);
});
