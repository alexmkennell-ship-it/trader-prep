const test=require("node:test");const assert=require("node:assert/strict");const {replay,demoQuotes}=require("../autopilot.js");
test("signals fill on next quote and fees reconcile",()=>{const d=demoQuotes(),r=replay(d);assert.equal(r.trades[0].entryTime,d[1].time);assert.ok(r.trades.every(t=>t.fees>0));assert.ok(Math.abs(r.trades.reduce((s,t)=>s+t.pnl,0)-r.pnl)<1e-8)});
test("grade and hold comparators use independent ledgers",()=>{const d=demoQuotes();assert.equal(replay(d,"graded").trades.length,2);assert.equal(replay(d,"hold").trades.length,1);assert.equal(replay(d).trades.length,3)});
test("budget rejects unaffordable contracts",()=>assert.equal(replay(demoQuotes(),"rules",{budget:1}).trades.length,0));
test("duplicate or reversed timestamps and mixed contracts fail",()=>{const d=demoQuotes();assert.throws(()=>replay([d[0],d[0]]));assert.throws(()=>replay([d[1],d[0]]));assert.throws(()=>replay([d[0],{...d[1],contract:"OTHER"}]))});
test("stale entry is not filled",()=>{const d=demoQuotes().slice(0,3);d[1].time="2026-01-05T15:10:00Z";d[2].time="2026-01-05T15:11:00Z";assert.equal(replay(d).trades.length,0)});
test("bad prices and missing grades rejected",()=>{const d=demoQuotes();assert.throws(()=>replay([{...d[0],ask:0},d[1]]));delete d[0].grade;assert.throws(()=>replay(d,"graded"))});
