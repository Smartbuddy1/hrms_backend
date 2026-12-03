const dayMs = 86400000;
export const allowance = 6;

export function todayInIndia(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${year}-${month}-${day}`;
}

export function addDays(value, amount) {
  return new Date(Date.parse(value) + amount * dayMs).toISOString().slice(0, 10);
}

export function weekContaining(date) {
  const day = new Date(date).getUTCDay();
  const monday = addDays(date, -((day + 6) % 7));
  return [monday, addDays(monday, 6)];
}

export function duration(from, to) {
  return (Date.parse(to) - Date.parse(from)) / dayMs + 1;
}

export function monthBounds(year, index) {
  const first = new Date(Date.UTC(year, index, 1)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(year, index + 1, 0)).toISOString().slice(0, 10);
  return [first, last];
}

function overlappingDays(record, first, last) {
  const from = record.from_date > first ? record.from_date : first;
  const to = record.to_date < last ? record.to_date : last;
  return from <= to ? duration(from, to) : 0;
}

export function leaveSummary(records, year, paidAllowance = allowance, casualAllowance = allowance) {
  const approved = records.filter(record => record.approved_management && record.approved_hr)
    .sort((a,b)=>a.from_date.localeCompare(b.from_date)||(a.id||0)-(b.id||0));
  const months = Array.from({length:12},(_,index)=>({month:index+1,CL:0,PL:0}));
  const allocations = {};
  let remaining = paidAllowance;
  // Allocate chronologically inside each calendar year; approved paid days
  // beyond the employee's allowance count as casual leave.
  for(const month of months){
    const bounds=monthBounds(year,month.month-1);
    for(const record of approved){
      const days=overlappingDays(record,...bounds);
      const paid=record.leave_type==='PL'?Math.min(remaining,days):0;
      const casual=days-paid;
      remaining-=paid;month.PL+=paid;month.CL+=casual;
      if(record.id!=null){const entry=allocations[record.id]??={PL:0,CL:0};entry.PL+=paid;entry.CL+=casual;}
    }
  }
  const used = months.reduce((total, month) => ({ CL: total.CL + month.CL, PL: total.PL + month.PL }), { CL: 0, PL: 0 });
  return { year, months, allocations, allocated: { CL: casualAllowance, PL: paidAllowance }, used, balance: { CL: casualAllowance - used.CL, PL: paidAllowance - used.PL } };
}

export function odSummary(records, year) {
  const visits = [...records].sort((a, b) => a.from_date.localeCompare(b.from_date));
  const ranges = [];
  for (const visit of visits) {
    const previous = ranges.at(-1);
    if (previous && visit.from_date <= previous.to_date) {
      if (visit.to_date > previous.to_date) previous.to_date = visit.to_date;
    } else {
      ranges.push({ from_date: visit.from_date, to_date: visit.to_date });
    }
  }
  const months = Array.from({ length: 12 }, (_, index) => {
    const bounds = monthBounds(year, index);
    return { month: index + 1, days: ranges.reduce((sum, record) => sum + overlappingDays(record, ...bounds), 0) };
  });
  return { year, months, total: months.reduce((sum, month) => sum + month.days, 0) };
}
