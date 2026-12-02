import { Router } from 'express';
import { rows, execute, insertId, transaction } from '../config/db.js';
import { isHR, requireHR, requireEmployeeAccess } from '../middleware/auth.js';
import { choice, HttpError, missing } from '../utils/validation.js';
import { validUuid } from '../services/resume-criteria.js';
import { duration, leaveSummary, todayInIndia } from '../services/calendar.js';
import { readObject } from '../services/s3.js';
import { requireActiveEmployee } from '../services/employee-status.js';
import { overlappingLeaves, uncoveredLeaveRanges } from '../services/medical-leave-overlap.js';

export const medicalLeave = Router();
medicalLeave.use(requireHR);
const event = (id,user,message,c) => execute('INSERT INTO hrms.medical_leave_events (request_id,actor_id,event) VALUES ($1,$2,$3)',[id,user,message],c);
async function record(req,c,lock=false) {
  const [r]=await rows('SELECT * FROM hrms.medical_leave_requests WHERE id=$1'+(lock?' FOR UPDATE':''),[validUuid(req.params.id,'request')],c);
  if(!r)missing('Medical leave request not found.');
  requireEmployeeAccess(req.user,r.employee_id);
  return r;
}
medicalLeave.get('/',async(req,res)=>{
  const records=await rows(`SELECT r.id,r.employee_id,r.from_date,r.to_date,r.reason,r.remarks,r.status,r.report_file_id,
    r.created_at,r.submitted_at,r.reviewed_at,r.leave_record_id,r.identity_verified,
    (r.report_file_id IS NOT NULL OR r.report_object_key IS NOT NULL) AS has_report,
    e.full_name,e.employee_number,e.department,e.designation
    FROM hrms.medical_leave_requests r JOIN hrms.employees e ON e.id=r.employee_id
    WHERE ${isHR(req.user)?"r.status<>'Draft'":'r.employee_id=$1'} ORDER BY r.created_at DESC`,isHR(req.user)?[]:[req.user.employee_id]);
  res.json(records.map(r=>({...r,days:duration(r.from_date,r.to_date)})));
});
medicalLeave.get('/:id/overlaps',async(req,res)=>{
  const r=await record(req);
  res.json(await rows(`SELECT l.id,l.from_date,l.to_date,l.leave_type,l.approved_management,l.approved_hr,
    EXISTS(SELECT 1 FROM hrms.medical_leave_requests m WHERE m.leave_record_id=l.id) AS already_linked
    FROM hrms.leave_records l WHERE l.employee_id=$1 AND l.from_date<=$2 AND l.to_date>=$3
    ORDER BY l.from_date,l.id`,[r.employee_id,r.to_date,r.from_date]));
});
medicalLeave.get('/:id/events',async(req,res)=>{
  const r=await record(req);
  res.json(await rows('SELECT v.event,v.occurred_at,u.name AS actor FROM hrms.medical_leave_events v LEFT JOIN hrms.users u ON u.id=v.actor_id WHERE request_id=$1 ORDER BY v.id',[r.id]));
});
medicalLeave.get('/:id/report',async(req,res)=>{
  const r=await record(req);
  const [f]=r.report_object_key?[{file_name:r.report_name,mime_type:r.report_mime,object_key:r.report_object_key}]:await rows('SELECT file_name,mime_type,object_key FROM hrms.private_files WHERE id=$1',[r.report_file_id]);
  if(!f)missing('Medical report not found.');
  const bytes=await readObject(f.object_key);
  if(req.query.download==='1')res.attachment(f.file_name);
  res.type(f.mime_type).send(bytes);
});
medicalLeave.post('/:id/review',requireHR,async(req,res)=>{
  const decision=choice(req.body?.decision,'decision',['Approved','Rejected']);
  await transaction(async c=>{
    const r=await record(req,c,true);
    if(r.status===decision)return;
    if(r.status!=='Pending')throw new HttpError(409,'Only pending requests can be reviewed.');
    let leaveId=null;
    if(decision==='Approved'){
      if(!r.identity_verified && req.body.identity_confirmed!==true)throw new HttpError(400,'Confirm the request with the employee before approval.');
      const type=choice(req.body.leave_type,'leave type',['CL','PL']);
      if(req.body.approved_management!==true)throw new HttpError(400,'Record Management approval before approving medical leave.');
      const [employee]=await rows('SELECT id,paid_leave_allowance,casual_leave_allowance FROM hrms.employees WHERE id=$1 FOR UPDATE',[r.employee_id],c);
      await requireActiveEmployee(r.employee_id, c, 'This employee has completed their exit. Reject or close this request.');
      const existing=await rows('SELECT * FROM hrms.leave_records WHERE employee_id=$1 FOR UPDATE',[r.employee_id],c);
      const covered=overlappingLeaves(existing,r).filter(x=>x.approved_management&&x.approved_hr);
      const differentType=covered.find(x=>x.leave_type!==type);
      if(differentType){
        const existingType=differentType.leave_type==='PL'?'Paid Leave':'Casual Leave';
        const selectedType=type==='PL'?'Paid Leave':'Casual Leave';
        throw new HttpError(409,`Approved leave #${differentType.id} overlapping these dates is ${existingType}. Select ${existingType} or correct the existing leave record before approving this ${selectedType} request.`);
      }
      const ranges=uncoveredLeaveRanges(existing,r);
      const proposed=ranges.map(range=>({...range,leave_type:type,approved_management:true,approved_hr:true}));
      for(let year=Number(r.from_date.slice(0,4));year<=Number(r.to_date.slice(0,4));year++){
        const before=leaveSummary(existing,year,employee.paid_leave_allowance,employee.casual_leave_allowance);
        const after=leaveSummary([...existing,...proposed],year,employee.paid_leave_allowance,employee.casual_leave_allowance);
        if(type==='CL'&&after.balance.CL<0&&after.used.CL>before.used.CL)throw new HttpError(409,'Insufficient CL balance for '+year+'.');
      }
      const created=[];
      for(const range of ranges){
        const id=await insertId(`INSERT INTO hrms.leave_records
          (employee_id,leave_type,application_date,from_date,to_date,reason,approved_management,approved_hr)
          VALUES ($1,$2,$3,$4,$5,$6,TRUE,TRUE)
          ON CONFLICT (employee_id,leave_type,from_date,to_date) DO UPDATE
          SET approved_management=TRUE,approved_hr=TRUE`,
          [r.employee_id,type,todayInIndia(),range.from_date,range.to_date,'Medical urgency: '+r.reason],c);
        created.push(id);
      }
      leaveId=created[0]??covered[0]?.id;
      await event(r.id,req.user.id,'Approved. Existing leave records: '+(covered.map(x=>'#'+x.id).join(', ')||'none')+
        '. New approved days: '+ranges.reduce((sum,x)=>sum+duration(x.from_date,x.to_date),0)+
        '. Saved leave records: '+(created.map(id=>'#'+id).join(', ')||'none')+'. Previously approved days were not deducted again.',c);
    }
    await execute('UPDATE hrms.medical_leave_requests SET status=$1,leave_record_id=$2,reviewed_by=$3,reviewed_at=CURRENT_TIMESTAMP WHERE id=$4',[decision,leaveId,req.user.id,r.id],c);
    await event(r.id,req.user.id,decision==='Approved'&&!r.identity_verified?'Employee identity confirmed by HR; Approved':decision,c);
  });res.json({status:decision});
});
