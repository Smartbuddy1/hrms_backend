import test from 'node:test';
import assert from 'node:assert/strict';
import { uncoveredLeaveRanges } from '../src/services/medical-leave-overlap.js';
import { leaveSummary } from '../src/services/calendar.js';
const request={from_date:'2026-11-26',to_date:'2026-11-28'};
const existing={id:14,from_date:'2026-11-28',to_date:'2026-11-29',leave_type:'CL',approved_hr:true,approved_management:true};
test('partial overlap deducts only uncovered days; repeated approval adds none',()=>{
 const ranges=uncoveredLeaveRanges([existing],request);
 assert.deepEqual(ranges,[{from_date:'2026-11-26',to_date:'2026-11-27'}]);
 const records=[existing,...ranges.map(r=>({...existing,...r,id:15}))];
 assert.equal(leaveSummary(records,2026,6,6).balance.CL,2);
 assert.deepEqual(uncoveredLeaveRanges(records,request),[]);
});
test('multiple covered ranges, year boundary, and pending leave',()=>{
 const r={from_date:'2026-12-30',to_date:'2027-01-03'};
 const covered=[{...existing,from_date:'2026-12-31',to_date:'2027-01-01'},{...existing,from_date:'2027-01-03',to_date:'2027-01-03'}];
 assert.deepEqual(uncoveredLeaveRanges(covered,r),[{from_date:'2026-12-30',to_date:'2026-12-30'},{from_date:'2027-01-02',to_date:'2027-01-02'}]);
 assert.deepEqual(uncoveredLeaveRanges([{...existing,approved_hr:false}],request),[request]);
});
