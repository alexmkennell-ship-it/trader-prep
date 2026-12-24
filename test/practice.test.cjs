const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const engine=vm.runInNewContext(fs.readFileSync('practice/engine.js','utf8')+'\nTraderPrepPractice');
const config={family:'openingBreak',lookback:20,threshold:.1,stop:1,ratio:2,direction:'both',period:'all',regime:'any',volume:'any'};
const options={product:'MES',scenario:'mixed',seed:12026,sessions:100,configuration:config};
const plain=x=>JSON.parse(JSON.stringify(x));
const finish=(o,chunk)=>{const e=engine.experiment(o);let status;do{status=e.step(chunk)}while(!status.completed);return plain(e.report())};
test('synthetic price paths are deterministic, complete, tick-aligned and explicitly artificial',()=>{
 for(const product of ['MES','MNQ'])for(const condition of Object.keys(engine.scenarios)){
  const a=engine.createInput(product,condition,7,1),b=engine.createInput(product,condition,7,1);
  assert.deepEqual(plain(a),plain(b));assert.equal(a.source,'synthetic');assert.equal(a.bars.length,120);
  for(const bar of a.bars){assert.ok(bar.volume>0&&bar.low>0);assert.ok(bar.high>=Math.max(bar.open,bar.close)&&bar.low<=Math.min(bar.open,bar.close));assert.ok([bar.open,bar.high,bar.low,bar.close].every(x=>Number.isInteger(x*4)))}
  assert.notDeepEqual(plain(a),plain(engine.createInput(product,condition,8,1)));
 }
});
test('paired exits and control reconcile; chunk size never changes the results',()=>{
 const a=finish(options,20),b=finish(options,3);assert.deepEqual(a,b);assert.equal(a.source,'synthetic');assert.equal(a.risk.maxTradeRisk,43.25);
 assert.deepEqual(Object.keys(a.results),['bracket','trail','breakEven','time']);
 for(const r of Object.values(a.results)){
  assert.ok(Number.isFinite(r.pnl)&&Number.isFinite(r.stress)&&Number.isFinite(r.random));
  assert.equal(r.halves.reduce((n,x)=>n+x,0),r.pnl);assert.equal(r.stressHalves.reduce((n,x)=>n+x,0),r.stress);
  assert.equal(Object.values(r.conditions).reduce((n,x)=>n+x.sessions,0),100);
  assert.equal(Object.values(r.conditions).reduce((n,x)=>n+x.trades,0),r.trades);
  assert.equal(Object.values(r.exitReasons).reduce((n,x)=>n+x,0),r.trades);
 }
});
test('invalid inputs rejected and incomplete run cannot be exported',()=>{
 for(const bad of [{product:'SPY'},{seed:-1},{sessions:60},{scenario:'actual'},{configuration:{...config,stop:999}}])assert.throws(()=>engine.experiment({...options,...bad}));
 const e=engine.experiment(options);assert.throws(()=>e.report(),/Complete/);assert.throws(()=>e.step(21));assert.equal(e.step(1).done,1);
});
