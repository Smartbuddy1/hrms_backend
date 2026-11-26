import test from 'node:test';
import assert from 'node:assert/strict';
import { overlappingLeaves, canLinkMedicalLeave } from '../src/services/medical-leave-overlap.js';
const request={from_date:'2026-11-25',to_date:'2026-11-27'};
const existing={from_date:'2026-11-25',to_date:'2026-11-28',leave_type:'CL',approved_management:1,approved_hr:1};
test('medical request can link to an approved containing leave of same type',()=>{
 assert.equal(canLinkMedicalLeave(existing,request,'CL'),true);
 assert.equal(canLinkMedicalLeave({...existing,to_date:request.to_date},request,'CL'),true);
});
test('partial overlap, different type and pending leave cannot be linked',()=>{
 assert.equal(canLinkMedicalLeave({...existing,from_date:'2026-11-26'},request,'CL'),false);
 assert.equal(canLinkMedicalLeave(existing,request,'PL'),false);
 assert.equal(canLinkMedicalLeave({...existing,approved_hr:0},request,'CL'),false);
 assert.equal(overlappingLeaves([existing],request).length,1);
 assert.equal(overlappingLeaves([{...existing,from_date:'2026-11-28'}],request).length,0);
});
