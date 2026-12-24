// Build the in-app document from the standalone paper sources. Run node tools/embed-paper.cjs.
const fs=require('node:fs');
const crypto=require('node:crypto');
const shell="<!-- desk:start -->\n<script>\n(()=>{\n const deskPages={paper:'autopilot',autopilot:'autopilot',journal:'journal',lab:'lab',settings:'settings'};\n const hashes={autopilot:'#paper',journal:'#journal',lab:'#lab',settings:'#settings'};\n const frame=document.createElement('iframe');\n frame.id='deskFrame';frame.title='TraderPrep paper workspace';\n let page=null,loaded=false,supervision=false;\n const banner=document.getElementById('deskReturn'),modeLabel=document.getElementById('paperOnly');\n function updateBanner(){banner.hidden=!supervision||!!page}\n function unload(e){if(supervision){e.preventDefault();e.returnValue=''}}\n function updateSupervision(required){if(supervision===required)return;supervision=required;if(required)window.addEventListener('beforeunload',unload);else window.removeEventListener('beforeunload',unload);updateBanner()}\n function sendPage(){if(loaded&&page)frame.contentWindow.postMessage({type:'traderprep:page',page},location.origin)}\n function workspace(){\n  const key=location.hash.slice(1).toLowerCase(),next=Object.hasOwn(deskPages,key)?deskPages[key]:null;\n  if(!next&&page&&frame.isConnected&&supervision){\n   if(!confirm('Markets hides live position monitoring. Your desk stays connected, but continue to supervise the paper session and check Alpaca. View Markets?')){location.hash=hashes[page];return}\n  }\n  const active=next||(key==='market-settings'?'settings':'markets');\n  for(const a of document.querySelectorAll('#workspaceNav a')){if(a.dataset.page===active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')}\n  document.body.dataset.workspace=next?'desk':key==='market-settings'?'market-settings':'markets';\n  document.documentElement.style.overflow=next?'hidden':'';\n  if(next){\n   page=next;\n   if(!frame.isConnected){\n    loaded=false;\n    frame.srcdoc=__PAYLOAD__;\n    document.body.append(frame);\n   }\n   frame.hidden=false;frame.inert=false;sendPage();\n  }else if(frame.isConnected){\n   page=null;frame.hidden=true;frame.inert=true;\n   if(loaded)frame.contentWindow.postMessage({type:'traderprep:market'},location.origin);\n  }\n  updateBanner();\n  if(!next)window.scrollTo(0,0);\n }\n window.addEventListener('message',e=>{\n  if(!frame.isConnected||e.source!==frame.contentWindow||e.origin!==location.origin)return;\n  if(e.data?.type==='traderprep:ready'){loaded=true;sendPage()}\n  else if(e.data?.type==='traderprep:supervision'&&typeof e.data.required==='boolean')updateSupervision(e.data.required);\n  else if(e.data?.type==='traderprep:mode'&&['paper','demo'].includes(e.data.mode)){modeLabel.textContent=e.data.mode==='demo'?'DEMO':'PAPER ONLY';modeLabel.dataset.mode=e.data.mode;}\n  else if(e.data?.type==='traderprep:navigate'&&Object.hasOwn(hashes,e.data.page)){const hash=hashes[e.data.page];if(location.hash===hash)sendPage();else location.hash=hash}\n });\n window.addEventListener('hashchange',workspace);\n workspace();\n})();\n</script>\n<!-- desk:end -->";
function build(index){
 const read=file=>fs.readFileSync(file,'utf8');
 const js=read('practice/engine.js')+'\n'+read('paper.js');
 const doc=read('paper.html')
 .replace('<link rel="stylesheet" href="theme.css"><link rel="stylesheet" href="paper.css"><link rel="manifest" href="manifest.webmanifest">','<style>'+read('theme.css')+'\n'+read('paper.css')+'</style>')
 .replace("default-src 'self';","default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-"+crypto.createHash('sha256').update(js).digest('base64')+"';")
 .replace('<script defer src="practice/engine.js"></script>','')
 .replace('<script defer src="paper.js"></script>','')
 .replace('<a href="./index.html">','<a href="./#markets" target="_top">')
 .replace('</body>',()=>'<script>'+js+'</script></body>');
 const payload=JSON.stringify(doc).replaceAll('<','\\u003c');
 const css=read('theme.css')+'\n'+read('style.css');
 if(/<\/style/i.test(css))throw Error('Invalid embedded CSS');
 const styles='<!-- workspace-style:start -->\n<style id="workspaceStyles">\n'+css+'\n</style>\n<!-- workspace-style:end -->';
 if(!index.includes('<!-- workspace-style:start -->'))throw Error('Missing workspace style markers');
 index=index.replace(/<!-- workspace-style:start -->[\s\S]*?<!-- workspace-style:end -->/,()=>styles);
 return index.replace(/<!-- desk:start -->[\s\S]*?<!-- desk:end -->/,()=>shell.replace('__PAYLOAD__',()=>payload));
}
if(require.main===module)fs.writeFileSync('index.html',build(fs.readFileSync('index.html','utf8')));
module.exports=build;
