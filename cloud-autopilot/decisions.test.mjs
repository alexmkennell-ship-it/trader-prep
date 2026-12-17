import {test} from 'node:test';
import assert from 'node:assert/strict';
import {database} from './test-db.mjs';
import {period,init,record,attempt,reconcile,sync,report,usage} from './decisions.mjs';
function fixture(){
 const db=database();init(db);init(db);
 const snap={a:{id:'a'},q:{bp:50,ap:50.1},close:Date.now()+3600000,p:{qty:1,avg_entry_price:49}};
 const id=record(db,snap,'XYZ',{side:'sell',reason:'Exit'},'Trailing exit',25);
 attempt(db,{id,account:'a',limit:50,qty:1},snap.p);
 const order={id:'abc',client_order_id:'tpd-'+id,side:'sell',symbol:'XYZ',status:'partially_filled',filled_qty:0.25,filled_avg_price:50};
 return {db,snap,order};
}
test('Monday weeks and leap month',()=>{
 assert.deepEqual(period('2026-01-01','week'),['2025-12-29','2026-01-05']);
 assert.deepEqual(period('2024-02-29','month'),['2024-02-01','2024-03-01']);
 assert.throws(()=>period('2025-02-29','month'));
});
test('only observed fills count, partial updates replace, reject mismatches and duplicates',()=>{
 const {db,order}=fixture(),view=()=>report(db,'a',{});
 assert.equal(view().groups.length,0);
 reconcile(db,'a',{...order,symbol:'BAD'});assert.equal(view().groups.length,0);
 reconcile(db,'a',order);assert.equal(view().groups[0].net,.25);
 reconcile(db,'a',{...order,status:'filled',filled_qty:1,filled_avg_price:48.5});
 reconcile(db,'a',order);assert.equal(view().groups[0].net,-.5);
 assert.equal(view().summary.pending,0);assert.equal(report(db,'b',{}).rows.length,0);
});
test('30-minute quote comparisons are isolated from actual P&L and skip gaps',async()=>{
 const {db,snap,order}=fixture();
 record(db,{...snap,p:null},'XYZ',{side:'hold'},'AI Assist',25);
 const view=()=>report(db,'a',{});
 const target=view().rows[0].target;
 await sync(db,'a',async path=>path.includes('/orders')?{...order,status:'canceled',filled_qty:0}:{bars:[{t:new Date(target-60000).toISOString(),c:51}]},target+90000);
 assert.equal(view().summary.better,1);assert.equal(view().groups.length,0);
 assert.equal(view().rows.find(r=>r.side==='sell').delta,-1);
 record(db,snap,'XYZ',{side:'hold'},'AI Autopilot',25);
 await sync(db,'a',async()=>({bars:[]}),target+1800000);
 assert.equal(view().summary.measured,1);assert.ok(view().rows.some(d=>d.noBar));
});
test('costs exclude unknown models and account for input caching',()=>{
 const result={usage:{input_tokens:1000,input_tokens_details:{cached_tokens:400},output_tokens:100}};
 assert.equal(usage(result,'other').cost,null);
 assert.ok(Math.abs(usage(result,'gpt-4o-mini').cost-.00018)<1e-12);
});
test('older records remain available beyond 100 decisions',()=>{
 const {db,snap}=fixture();
 for(let i=0;i<110;i++)record(db,snap,'XYZ',{side:'hold'},'AI Autopilot',25);
 const page=report(db,'a',{kind:'month',page:3});assert.equal(page.summary.n,111);assert.equal(page.rows.length,21);
});

test('stop fill difference is distinct from quoted spread and realized pnl',()=>{
 const {db,snap,order}=fixture(),id=order.client_order_id.slice(4);
 attempt(db,{id,account:'a',orderType:'stop',stopPrice:49.5,qty:1},snap.p);
 reconcile(db,'a',{...order,status:'filled',filled_qty:1,filled_avg_price:49.25});
 const d=report(db,'a',{}).rows[0];
 assert.equal(d.stopFillDifference,.25);assert.equal(d.pnl,.25);assert.equal(d.executionCosts,undefined);
});
