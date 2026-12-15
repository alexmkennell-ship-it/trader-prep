function ctHourMinute(d){
  try{
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone:'America/Chicago',
      hourCycle:'h23',
      weekday:'short',
      hour:'2-digit',
      minute:'2-digit'
    }).formatToParts(d);
    let hh=0, mm=0, wd='Sun';
    for(const p of parts){
      if(p.type==='hour') hh = parseInt(p.value,10);
      if(p.type==='minute') mm = parseInt(p.value,10);
      if(p.type==='weekday') wd = p.value;
    }
    const map={Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6};
    return {hh, mm, day:map[wd]};
  }catch(_){ return {hh:d.getHours(), mm:d.getMinutes(), day:d.getDay()}; }
}
function isTopstepOpen(d){
  const {hh, mm, day} = ctHourMinute(d||new Date());
  // 24/5 schedule: closed 15:10–17:00 CT Mon–Thu, and from Fri 15:10 until Sun 17:00
  if(day === 6) return false; // Saturday
  if(day === 0 && hh < 17) return false; // Sunday before 5:00 pm CT
  if(day === 5 && (hh>15 || (hh===15 && mm>=10))) return false; // Friday after 3:10 pm CT
  const closed = ((hh>15 || (hh===15 && mm>=10)) && hh<17);
  return !closed;
}
function selectWindow(bars,minutes){
  if(!bars.length) return [];
  const cutoff=bars.at(-1).t-(minutes-1)*60000;
  const recent=bars.filter(b=>b.t>=cutoff);

  return recent;
}

function barDelayed(timestamp,now){
  return !Number.isFinite(timestamp) || now-timestamp>=300000 || timestamp>now+60000;
}

function dailyPoints(chart, now=Date.now()){
  const closes=chart?.indicators?.quote?.[0]?.close||[];
  const regular=chart?.meta?.currentTradingPeriod?.regular;
  const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'});
  const points=[];
  for(const [i,stamp] of (chart?.timestamp||[]).entries()){
    const close=closes[i];
    if(!Number.isFinite(close)||close<=0||!Number.isFinite(stamp)||stamp*1000>now)continue;
    if(regular && stamp>=regular.start && now<regular.end*1000)continue;
    points.push({date:date.format(stamp*1000),close});
  }
  return points;
}

if(typeof module!=='undefined')module.exports={isTopstepOpen,selectWindow,barDelayed,dailyPoints};
