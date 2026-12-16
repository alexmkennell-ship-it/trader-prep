// Build the in-app document from the standalone paper sources. Run node tools/embed-paper.cjs.
const fs=require('node:fs');
function build(index){
 const read=file=>fs.readFileSync(file,'utf8');
 const doc=read('paper.html')
 .replace('<link rel="stylesheet" href="paper.css"><link rel="manifest" href="manifest.webmanifest">','<style>'+read('paper.css')+'</style>')
 .replace("default-src 'self';","default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-"+require('node:crypto').createHash('sha256').update(read('paper.js')).digest('base64')+"';")
 .replace('<script defer src="paper.js"></script>','')
 .replace('<a href="./index.html">','<a href="./#markets" target="_top">')
 .replace('</body>',()=>'<script>'+read('paper.js')+'</script></body>');
 const payload=JSON.stringify(doc).replaceAll('<','\\u003c');
 const shell=`<!-- desk:start -->
<script>
(()=>{
 const frame=document.createElement('iframe');
 frame.title='Paper Trading';
 frame.style.cssText='position:fixed;inset:0;z-index:2147483647;width:100%;height:100%;border:0;background:#111018';
 function workspace(){
  if(location.hash==='#paper'){
   if(frame.isConnected)return;
   frame.srcdoc=${payload};
   document.body.append(frame);
   document.documentElement.style.overflow='hidden';
   frame.focus();
  }else if(frame.isConnected){
   frame.remove();
   document.documentElement.style.overflow='';
   document.querySelector('a[href="#paper"]').focus();
  }
 }
 window.addEventListener('hashchange',workspace);
 workspace();
})();
</script>
<!-- desk:end -->`;
 return index.replace(/<!-- desk:start -->[\s\S]*?<!-- desk:end -->/,()=>shell);
}
if(require.main===module)fs.writeFileSync('index.html',build(fs.readFileSync('index.html','utf8')));
module.exports=build;
