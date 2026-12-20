import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
import {test} from 'node:test';
const hook=registerHooks({resolve(specifier,context,next){
 if(specifier==='cloudflare:workers')return {url:'data:text/javascript,export class DurableObject { constructor(ctx,env){this.ctx=ctx;this.env=env} }',shortCircuit:true};
 return next(specifier,context);
}});
const {Autopilot}=await import('./worker.mjs');
hook.deregister();

test('options connectivity check sends Luna-compatible strict output, without orders',async t=>{
 let state,body;
 const log=[];
 t.mock.method(globalThis,'fetch',async (url,opt)=>{
  const path=new URL(url).pathname;
  if(path==='/v2/account')return Response.json({id:'fixture'});
  if(path==='/v1beta1/options/snapshots/SPY')return Response.json({snapshots:{fixture:{latestQuote:{}}}});
  assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(opt.method,'POST');
  body=JSON.parse(opt.body);
  return Response.json({status:'completed',output:[{content:[{type:'output_text',text:'{"grade":0,"reason":"synthetic fixture"}'}]}]});
 });
 const sql={exec:(...args)=>log.push(args)};
 const env={RUN_MODE:'CHECK',OPENAI_API_KEY:'stub',ALPACA_PAPER_KEY:'stub',ALPACA_PAPER_SECRET:'stub'};
 const worker=new Autopilot({storage:{sql,async get(){return state},async put(_key,value){state=value}}},env);
 await worker.tick();
 assert.equal(state.checkPassed,true);
 assert.ok(log.some(args=>args[2]==='connectivity_passed'));
 assert.equal(body.model,'gpt-6-luna');assert.deepEqual(body.reasoning,{effort:'none'});
 assert.equal(body.store,false);assert.ok(!('temperature' in body));
 assert.equal(body.text.format.strict,true);
});
