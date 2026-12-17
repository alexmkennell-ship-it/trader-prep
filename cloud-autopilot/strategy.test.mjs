import {test} from 'node:test';
import assert from 'node:assert/strict';
import {features,entryEligible,closedBars,fillHoldDeadline} from './strategy.mjs';
const now=Date.parse('2026-12-17T16:30:25Z'),minute=60000;
const q={bp:100,ap:100.1,t:new Date(now-1000).toISOString()};
const rows=Array.from({length:31},(_,i)=>({t:new Date(Math.floor(now/minute)*minute-i*minute).toISOString(),o:100,h:101,l:99,c:100.5,v:10,vw:100.2}));
test('completed bars exclude unfinished and duplicate data',()=>{
 const out=closedBars([...rows,rows[1]],now);assert.equal(out.length,30);assert.ok(out.at(-1).t+minute<=now);
});
test('feature input contains actual lookback, VWAP and nullable benchmark',()=>{
 const f=features({symbol:'ABC',q,bars:rows,benchmark:[],close:now+3600000,budget:25,now});assert.equal(f.vwap,100.2);assert.equal(f.spyReturnPct,null);assert.equal(f.barsAvailable,30);assert.equal(f.minutesToClose,60);
 const missing=features({symbol:'ABC',q,bars:rows.map(b=>({...b,vw:undefined})),close:now+3600000,budget:25,now});assert.equal(missing.vwap,null);assert.equal(missing.midVsVwapPct,null);
});
test('spread and age threshold are entry-only and fail closed',()=>{assert.equal(entryEligible(q,now),true);assert.equal(entryEligible({...q,ap:100.3},now),false);assert.equal(entryEligible(q,now+15000),false);assert.equal(entryEligible({...q,ap:99},now),false)});
test('fill deadline ignores session start and falls back to observed partial fill',()=>{const g={placed:now-120000,firstFillObservedAt:now-60000};assert.equal(fillHoldDeadline(g,{filled_at:new Date(now-30000).toISOString()},now).holdUntil,now-30000+1800000);assert.equal(fillHoldDeadline(g,{},now).holdUntil,now-60000+1800000)});
