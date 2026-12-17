const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8'),paper=fs.readFileSync('paper.html','utf8'),js=fs.readFileSync('paper.js','utf8');
test('V72 preserves source IDs and includes persistent nav and a shared theme',()=>{
 for(const id of ['autopilotPage','historyModal','lab','settingsPage','globalSafety','stop','reconcilePending','confirmAbsent','retryExit','releaseFlat','adopt','login','pass','demoBanner','jFillCounts']){
  assert.equal((paper.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
 }
 for(const page of ['markets','autopilot','journal','lab','settings'])assert.ok(html.includes('data-page="'+page+'"'));
 assert.match(html,/href="theme.css"/);assert.match(paper,/href="theme.css"/);
 assert.match(js,/change\(true\);\nfor\(const \[i,b\]/);
 assert.match(js,/if\(change\(false\)\)navigate\('autopilot'\)/);
 assert.match(js,/buy decisions/);
 assert.doesNotMatch(paper,/<dialog/);
});
test('all directly referenced desk elements exist exactly once',()=>{
 const ids=[...js.matchAll(/\$\('([^']+)'\)/g)].map(m=>m[1]);
 for(const id of new Set(ids))assert.equal((paper.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
});
test('shell routes keep one authenticated frame, validate message sender and warn before disconnect',()=>{
 const script=html.match(/<!-- desk:start -->\s*<script>([\s\S]*?)<\/script>/)[1];
 const events={},messages=[],attrs={};let attaches=0,prompts=0,allowLeave=false;
 const origin='https://test.example',location={origin,hash:'#paper'};
 const frame={isConnected:false,contentWindow:{postMessage:(msg,target)=>messages.push({page:msg.page,target})},remove(){this.isConnected=false}};
 const links=['markets','autopilot','journal','lab','settings'].map(page=>({dataset:{page},setAttribute(k,v){attrs[page]=v},removeAttribute(){delete attrs[page]}}));
 const document={createElement:()=>frame,querySelectorAll:()=>links,body:{dataset:{},append(f){attaches++;f.isConnected=true}},documentElement:{style:{}}};
 const window={addEventListener:(k,f)=>{events[k]=f},scrollTo(){}};
 vm.runInNewContext(script,{document,window,location,confirm:()=>{prompts++;return allowLeave}});
 const receive=(data,source=frame.contentWindow,from=origin)=>events.message({data,source,origin:from});
 const go=hash=>{location.hash=hash;events.hashchange()};
 assert.equal(attaches,1);receive({type:'traderprep:ready'});
 assert.equal(messages.at(-1).page,'autopilot');
 go('#journal');go('#lab');go('#settings');assert.equal(attaches,1);assert.equal(messages.at(-1).page,'settings');
 receive({type:'traderprep:navigate',page:'autopilot'},{});
 assert.equal(location.hash,'#settings');
 receive({type:'traderprep:navigate',page:'autopilot'},frame.contentWindow,'https://wrong.example');
 assert.equal(location.hash,'#settings');
 receive({type:'traderprep:navigate',page:'unknown'});assert.equal(location.hash,'#settings');
 receive({type:'traderprep:supervision',required:true});
 go('#markets');assert.equal(prompts,1);assert.equal(location.hash,'#settings');assert.equal(frame.isConnected,true);
 allowLeave=true;go('#markets');assert.equal(frame.isConnected,false);assert.equal(document.body.dataset.workspace,'markets');assert.equal(attrs.markets,'page');
 go('#paper');assert.equal(attaches,2);
 receive({type:'traderprep:ready'});assert.equal(messages.at(-1).page,'autopilot');
});
test('desk page switching validates destination, discards review ticket and never invokes a trade',()=>{
 const source=js.slice(js.indexOf('function showPage(page)'),js.indexOf('function connectionUI()'));
 const nodes=Object.fromEntries(['autopilotPage','historyModal','lab','settingsPage','pageTitle','refresh'].map(id=>[id,{}]));
 let clears=0,loads=0,reports=0;
 const get=Function('$','clearTicket','loadLab','openJournal','document','window',`let currentPage='autopilot',labSeq=0,jSeq=0,selection=null,returnToLab=false,returnToJournal=false;const pages={autopilot:['autopilotPage','Autopilot'],journal:['historyModal','Journal'],lab:['lab','Strategy Lab'],settings:['settingsPage','Settings']};${source};return showPage`)(id=>nodes[id],()=>clears++,()=>loads++,()=>reports++,{}, {scrollTo(){}});
 get('journal');assert.equal(nodes.autopilotPage.hidden,true);assert.equal(nodes.historyModal.hidden,false);assert.equal(clears,1);assert.equal(reports,1);
 get('lab');assert.equal(loads,1);assert.equal(nodes.lab.hidden,false);
 get('settings');assert.equal(nodes.settingsPage.hidden,false);assert.equal(nodes.refresh.hidden,true);
 get('bogus');assert.equal(nodes.settingsPage.hidden,false);
});
