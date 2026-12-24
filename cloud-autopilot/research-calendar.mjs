// Frozen regular-session research calendar; not a statement that Globex is
// closed all day. Exclude CME's published US holiday dates BEFORE registration,
// even if a shortened session might trade. No runtime calendar/network lookup.
// Source: https://investor.cmegroup.com/static-files/1047cbcc-7569-40ab-bb6b-6973eea07ea3
// CME Group Trading Days Schedule, pages 1 (2026) and 2 (2027), dated 2026-09-18.
export const calendarRevision='cme-regular-2026-2027-v1';
const holidays=new Set([
 '2026-01-01','2026-01-19','2026-02-16','2026-04-03','2026-05-25','2026-06-19','2026-07-03','2026-09-07','2026-11-26','2026-12-25',
 '2027-01-01','2027-01-18','2027-02-15','2027-03-26','2027-05-31','2027-06-18','2027-07-05','2027-09-06','2027-11-25','2027-12-24'
]);
export function regularDates(after){
 const dates=[],excludedHolidays=[],d=new Date(after+'T12:00:00Z');
 if(!Number.isFinite(+d))throw Error('Invalid start date.');
 while(dates.length<60){
  d.setUTCDate(d.getUTCDate()+1);const date=d.toISOString().slice(0,10);
  if(date<'2026-01-01'||date>'2027-12-31')throw Error('Regular-session calendar coverage unavailable; update the published calendar before registering.');
  if(d.getUTCDay()%6===0)continue;
  if(holidays.has(date)){excludedHolidays.push(date);continue}
  dates.push(date);
 }
 return {dates,calendar:{revision:calendarRevision,excludedHolidays,source:'https://investor.cmegroup.com/static-files/1047cbcc-7569-40ab-bb6b-6973eea07ea3'}};
}
