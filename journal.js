// Local-only ledger. No credentials, remote writes or automatic migrations.
function initJournal() {
  const el=id=>document.getElementById(id);
  const key='trader-prep.journal.v1';
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});
  const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
  const message=el('pnlMsg');
  function read(){
    const rows=JSON.parse(localStorage.getItem(key)||'[]');
    if(!Array.isArray(rows)||rows.some(x=>!x || !['AK','BG'].includes(x.user)||!Number.isSafeInteger(x.cents)||!Number.isFinite(x.time))) throw Error();
    return rows;
  }
  function render(){
    let rows;
    try{rows=read()}catch{
      message.textContent='Cannot read this device’s log. No records were changed.';
      el('logPnl').disabled=true;
      return;
    }
    const today=day.format(Date.now());
    for(const user of ['AK','BG']){
      const mine=rows.filter(x=>x.user===user);
      for(const suffix of ['','All']){
        const cents=mine.filter(x=>suffix || day.format(x.time)===today).reduce((n,x)=>n+x.cents,0);
        el('chip'+user+suffix).textContent=money.format(cents/100);
        setChipColor(el('chip'+user+suffix+'Wrap'),cents);
      }
    }
    el('history').replaceChildren();
    for(const x of rows.slice(-12).reverse()){
      const li=document.createElement('li');
      li.textContent=[day.format(x.time),x.user,money.format(x.cents/100),x.note].filter(Boolean).join(' · ');
      el('history').append(li);
    }
    el('exportLog').disabled=el('undoLast').disabled=!rows.length;
  }
  function save(change){
    try {
      const rows=read();
      if(!change(rows))return false;
      localStorage.setItem(key,JSON.stringify(rows));
      render();
      return true;
    } catch {
      message.textContent='Could not save. Check browser storage and try again.';
      return false;
    }
  }
  el('logPnl').onclick=()=>{
    const value=el('pnlAmount').value.trim();
    const cents=Math.round(Number(value)*100);
    if(!/^[+-]?(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(value)||!Number.isSafeInteger(cents)){
      message.textContent='Enter an amount such as 125.50 or -75.';
      return;
    }
    const user=document.querySelector('input[name=who]:checked').value;
    if(save(rows=>rows.push({user,cents,note:el('pnlNote').value.trim(),time:Date.now()}))){
      message.textContent='Saved on this device.';
      el('pnlAmount').value=el('pnlNote').value='';
    }
  };
  el('undoLast').onclick=()=>{
    if(save(rows=>{
      const last=rows.at(-1);
      if(!last || !confirm('Remove '+last.user+' '+money.format(last.cents/100)+' from this device?'))return false;
      rows.pop();return true;
    })) message.textContent='Last entry removed.';
  };
  el('exportLog').onclick=()=>{
    const file=new Blob([JSON.stringify(read(),null,2)],{type:'application/json'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(file);a.download='trader-prep-log.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  };
  window.addEventListener('storage',render);
  document.addEventListener('visibilitychange',render);
  render();setInterval(render,60000);
}
