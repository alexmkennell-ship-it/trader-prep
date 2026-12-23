// Private, opt-in historical OHLCV cache. No provider calls, client data export,
// cross-window reuse, eviction, or dependence on the strategy revision.
const controlKey='futuresCacheControl:v1';
const prefix='futuresBars:v1:GLBX.MDP3:ohlcv-1m:continuous-v.0:';
const capacity=500;
const keyFor=s=>prefix+[s.product,s.start,s.end].join(':');
const check=(ok,message)=>{if(!ok)throw Error(message)};
export async function cacheControl(storage){
 const value=await storage.get(controlKey);
 return value??{enabled:false,keys:[]};
}
export const cacheInfo=c=>({enabled:c.enabled,count:c.keys.length,capacity});
export async function fingerprint(input){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(input)));
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
}
export async function configureCache(storage,c,enabled){
 if(enabled){
  check(c.enabled||c.keys.length===0,'Finish clearing the disabled cache before enabling retention.');
  c.enabled=true;await storage.put(controlKey,c);
 }else{
  // Disable reads first. If interrupted, the remaining keys are still known and
  // the explicit purge can be retried without orphaning unindexed raw bars.
  c.enabled=false;await storage.put(controlKey,c);
  for(const key of c.keys)await storage.delete(key);
  c.keys=[];await storage.put(controlKey,c);
 }
}
export async function readCache(storage,c,spec){
 if(!c.enabled)return null;
 const key=keyFor(spec);
 if(!c.keys.includes(key))return null;
 const row=await storage.get(key);
 check(row?.spec&&row?.input?.source==='databento'&&row.input.product===spec.product&&keyFor(row.spec)===key&&row.dataId===await fingerprint(row.input),'Stored historical session is missing or invalid. Clear cache before requesting replacement data.');
 return row;
}
export async function storeCache(storage,c,spec,input,dataId){
 if(!c.enabled)return false;
 const key=keyFor(spec);
 if(c.keys.includes(key))return true; // Never replace an existing snapshot.
 if(c.keys.length>=capacity)return false;
 const updated={...c,keys:[...c.keys,key]};
 // One atomic multi-key put. A record never exists without its index.
 await storage.put({[key]:{spec,input,dataId},[controlKey]:updated});
 c.keys=updated.keys;return true;
}

// Enumerate exact retained window specifications from the immutable cache index.
// No raw bars or provider request is required to register a discovery plan.
export function discoveryCacheSpecs(control){
 if(!control.enabled)return [];
 return control.keys.map(key=>{
  const match=key.startsWith(prefix)&&key.slice(prefix.length).match(/^(MES|MNQ):(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z):(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z)$/);
  return match?{product:match[1],start:match[2],end:match[3]}:null;
 }).filter(Boolean);
}
