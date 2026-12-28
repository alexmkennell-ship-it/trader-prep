const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const source=fs.readFileSync('paper.js','utf8');
const code=source.slice(source.indexOf('function stockHistoryWeeks('),source.indexOf('function stockHistoryValidate('))+source.slice(source.indexOf('function stockHistoryValidate('),source.indexOf('function stockHistoryValidate(')+source.slice(source.indexOf('function stockHistoryValidate(')).indexOf('\nfunction '))+source.slice(source.indexOf('// Private history resume state:'),source.indexOf('function initStockReplay('));
const {stockHistorySelection,stockHistoryRunWeeks}=Function(code+';return {stockHistorySelection,stockHistoryRunWeeks}')();
const selection={symbol:'IWM',feed:'iex',end:'2025-12-15',count:4,mode:false};
const weeks=['2025-11-24','2025-12-01','2025-12-08','2025-12-15'];
const record=(w,cached=true)=>({historyVersion:1,source:'alpaca',adjustment:'raw',symbol:'IWM',feed:'iex',week:w,bars:[],coverage:[],cached});
const state=mode=>({symbol:'IWM',feed:'iex',mode,weeks,next:0,bars:[],coverage:[],cached:0,records:[]});
test('saved selection strips secrets and validates exact supported range',()=>{
 assert.deepEqual(stockHistorySelection({...selection,auth:'never-save',bars:[1]}),selection);
 for(const x of [{symbol:'unsafe'},{end:'2025-12-19'},{mode:'fetch'},{count:53}])assert.throws(()=>stockHistorySelection({...selection,...x}));
});
test('interrupted fetch resumes at failed week and never duplicates completed week',async()=>{
 const s=state(false),calls=[];const report=()=>{};
 await assert.rejects(stockHistoryRunWeeks(s,async w=>{calls.push(w);if(w===weeks[2])throw Error('network');return record(w)},async()=>{},report),/network/);
 assert.equal(s.next,2);assert.equal(s.cached,2);
 await stockHistoryRunWeeks(s,async w=>{calls.push(w);return record(w)},async()=>{},report);
 assert.equal(s.next,4);assert.deepEqual(calls,[...weeks.slice(0,3),...weeks.slice(2)]);assert.equal(s.cached,4);
});
test('pause before next request preserves cursor; cache-only rejects uncached response',async()=>{
 const s=state(3),calls=[];let waits=0;
 await assert.rejects(stockHistoryRunWeeks(s,async w=>{calls.push(w);return record(w)},async()=>{if(++waits===2)throw Error('pause')},()=>{}),/pause/);
 assert.deepEqual(calls,[weeks[0]]);assert.equal(s.next,1);assert.equal(s.records.length,1);
 await assert.rejects(stockHistoryRunWeeks(s,async w=>record(w,false),async()=>{},()=>{}),/Cache-only/);assert.equal(s.next,1);assert.equal(s.records.length,1);
 await stockHistoryRunWeeks(s,async w=>record(w),async()=>{},()=>{});assert.equal(s.records.length,4);assert.equal(s.next,4);
});
