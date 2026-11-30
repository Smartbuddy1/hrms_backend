export function overlappingLeaves(records, request) {
  return records.filter(record => record.from_date <= request.to_date && record.to_date >= request.from_date);
}

export function canLinkMedicalLeave(record, request, type) {
  return record.from_date <= request.from_date && record.to_date >= request.to_date
    && Boolean(record.approved_management) && Boolean(record.approved_hr)
    && record.leave_type === type;
}
import { addDays } from './calendar.js';

// Subtract approved dates, retaining contiguous uncovered intervals.
export function uncoveredLeaveRanges(records, request) {
  let ranges = [{from_date:request.from_date,to_date:request.to_date}];
  for (const record of records.filter(r=>r.approved_management && r.approved_hr)) {
    ranges = ranges.flatMap(range => {
      if(record.to_date<range.from_date || record.from_date>range.to_date)return [range];
      const parts=[];
      if(record.from_date>range.from_date)parts.push({from_date:range.from_date,to_date:addDays(record.from_date,-1)});
      if(record.to_date<range.to_date)parts.push({from_date:addDays(record.to_date,1),to_date:range.to_date});
      return parts;
    });
  }
  return ranges;
}

