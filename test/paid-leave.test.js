import test from 'node:test';
import assert from 'node:assert/strict';
import {leaveSummary} from '../src/services/calendar.js';
const leave=(id,from,to,extra={})=>({id,from_date:from,to_date:to,leave_type:'PL',approved_management:true,approved_hr:true,...extra});
test('custom casual allowance includes direct casual leave and paid overflow',()=>{
 const records=[leave(1,'2026-01-01','2026-01-12'),leave(2,'2026-02-01','2026-02-03',{leave_type:'CL'})];
 const summary=leaveSummary(records,2026,10,8);
 assert.deepEqual(summary.allocated,{CL:8,PL:10});
 assert.deepEqual(summary.used,{CL:5,PL:10});
 assert.deepEqual(summary.balance,{CL:3,PL:0});
 assert.equal(leaveSummary([],2026,10,0).balance.CL,0);
});
test('employee paid quota spills excess approved days into casual leave',()=>{
 const records=[leave(1,'2026-01-01','2026-01-10'),leave(2,'2026-02-01','2026-02-02')];
 const summary=leaveSummary(records,2026,10);
 assert.deepEqual(summary.used,{CL:2,PL:10});assert.equal(summary.balance.PL,0);
 assert.deepEqual(summary.allocations[2],{CL:2,PL:0});
});
test('split leave across quota boundary and recompute after approval edit',()=>{
 const records=[leave(1,'2026-01-01','2026-01-08'),leave(2,'2026-02-01','2026-02-05')];
 assert.deepEqual(leaveSummary(records,2026,10).allocations[2],{PL:2,CL:3});
 records[0].approved_hr=false;
 assert.deepEqual(leaveSummary(records,2026,10).used,{PL:5,CL:0});
});
test('paid allowance resets at calendar year boundary',()=>{
 const records=[leave(1,'2026-12-25','2027-01-03')];
 assert.deepEqual(leaveSummary(records,2026,6).used,{CL:1,PL:6});
 assert.deepEqual(leaveSummary(records,2027,6).used,{CL:0,PL:3});
 assert.deepEqual(leaveSummary(records,2027,0).used,{CL:3,PL:0});
});
