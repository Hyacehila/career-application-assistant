// Also serialized into the page. Treat only unambiguous, fully labeled days as evidence.
export function calendarDate(value){
  const match=/^(\d{4})(?:年|-|\/)(\d{1,2})(?:月|-|\/)(\d{1,2})(?:日)?$/u.exec(String(value??'').normalize('NFKC').trim().replace(/\s+/gu,''));
  if(!match)return;
  const [,year,month,day]=match;
  if(+year<1000 || +month<1 || +month>12 || +day<1)return;
  if(new Date(Date.UTC(+year,+month-1,+day)).getUTCDate()!==+day)return;
  return `${year}-${month.padStart(2,'0')}-${day.padStart(2,'0')}`;
}

export function calendarDirection(label){
  const name=String(label??'').normalize('NFKC').trim();
  if(/^(?:上[一个]?月|previous month|prev month)$/iu.test(name))return -1;
  if(/^(?:下[一個个]?月|next month)$/iu.test(name))return 1;
  return 0;
}

export function calendarMonth(panel){
  if(!panel || !panel.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) || panel.closest('[aria-busy=true]'))return;
  const markers=[panel.getAttribute('aria-label'),panel.getAttribute('data-month'),
    ...[...panel.querySelectorAll('time[datetime],[data-month],h2,h3,[role=heading]')].filter(node=>node.checkVisibility())
      .map(node=>node.getAttribute('datetime') || node.getAttribute('data-month') || node.textContent)];
  const months=new Set(markers.map(text=>{
    const match=/^(\d{4})(?:年|-|\/)(\d{1,2})(?:月)?$/u.exec(String(text??'').normalize('NFKC').trim().replace(/\s+/gu,''));
    return match && +match[1]>=1000 && +match[2]>=1 && +match[2]<=12?`${match[1]}-${match[2].padStart(2,'0')}`:'';
  }).filter(Boolean));
  if(months.size===1)return [...months][0];
}

export function calendarDay(element,parse){
  if(!element.matches('button,[role=button],[role=option],[role=gridcell],[data-date]') ||
    element.querySelector('button,[role=button],[role=option],[data-date]'))return;
  const label=element.innerText?.trim()||'';
  const labels=[element.getAttribute('data-date'),element.getAttribute('aria-label'),
    element.querySelector('time[datetime]')?.getAttribute('datetime'),label];
  const dates=new Set(labels.map(parse).filter(Boolean));
  if(dates.size!==1)return;
  const [date]=dates;
  const day=/^(\d{1,2})(?:[日号])?$/u.exec(label.normalize('NFKC'));
  if(day && +day[1]!==Number(date.slice(-2)))return;
  const disabled=Boolean(element.closest(':disabled,[aria-disabled=true],[inert]'));
  const actionable=element.matches('button,[role=button],[role=option]') ||
    element.hasAttribute('tabindex') || getComputedStyle(element).cursor==='pointer';
  if(disabled || actionable)return {date,disabled};
}

export function readCalendar(owner,readMonth,readDay,parse){
  const panelId=owner.getAttribute('aria-controls') || owner.parentElement?.getAttribute('aria-controls');
  const panel=panelId&&owner.ownerDocument.getElementById(panelId);
  const month=readMonth(panel);
  if(!month || panel.contains(owner))return;
  const days=[...panel.querySelectorAll('button,[role=button],[role=option],[role=gridcell],[data-date]')]
    .filter(node=>node.checkVisibility()).map(node=>readDay(node,parse)).filter(Boolean);
  return {panelId,month,days};
}

function followingMonth(month){
  const year=Number(month.slice(0,4)),number=Number(month.slice(5));
  return number===12?`${year+1}-01`:`${year}-${String(number+1).padStart(2,'0')}`;
}

// A gap or duplicate before the first selectable day means the earliest day has not been proved.
export function earliestCalendarAction(calendar,today,clearedMonths){
  const start=today.slice(0,7),month=calendar.month;
  if(month<start)return {direction:1};
  let earliest=start;
  while(earliest<month && clearedMonths.has(earliest))earliest=followingMonth(earliest);
  if(month>earliest)return {direction:-1};
  const days=new Map();
  for(const day of calendar.days){
    if(day.date.slice(0,7)!==month)continue;
    days.set(day.date,days.has(day.date)?null:day);
  }
  const last=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate();
  for(let day=month===start?Number(today.slice(8)):1;day<=last;day++){
    const date=`${month}-${String(day).padStart(2,'0')}`;
    if(!days.get(date))return;
    if(!days.get(date).disabled)return {date};
  }
  clearedMonths.add(month);
  return {direction:1};
}
