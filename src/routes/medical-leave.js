import { Router } from 'express';
import { rows, execute, insertId, transaction } from '../config/db.js';
import { isHR, requireHR, requireEmployeeAccess } from '../middleware/auth.js';
import { choice, HttpError, missing } from '../utils/validation.js';
import { validUuid } from '../services/resume-criteria.js';
import { duration, leaveSummary, todayInIndia } from '../services/calendar.js';
import { readObject } from '../services/s3.js';
import { overlappingLeaves, canLinkMedicalLeave } from '../services/medical-leave-overlap.js';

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
      const existing=await rows('SELECT * FROM hrms.leave_records WHERE employee_id=$1 FOR UPDATE',[r.employee_id],c);
      const overlaps=overlappingLeaves(existing,r);
      if(req.body.existing_leave_id!=null){
        const linked=overlaps.find(x=>String(x.id)===String(req.body.existing_leave_id));
        if(overlaps.length!==1||!linked||!canLinkMedicalLeave(linked,r,type))throw new HttpError(409,'The selected leave must be approved, cover every requested date, and match the leave type. Review the existing leave records.');
        const attached=await rows('SELECT id FROM hrms.medical_leave_requests WHERE leave_record_id=$1',[linked.id],c);
        if(attached.length)throw new HttpError(409,'This leave is already linked to another medical request. Review that request instead.');
        leaveId=linked.id;
        await event(r.id,req.user.id,'Linked to existing approved leave #'+leaveId+'; no additional leave days deducted.',c);
      }else{
      if(overlaps.length)throw new HttpError(409,'These dates are already recorded. Review the existing leave shown below and confirm linking, or correct the conflicting leave in Leave Records.');
      const proposed={...r,leave_type:type,approved_management:true,approved_hr:true};
      for(let year=Number(r.from_date.slice(0,4));year<=Number(r.to_date.slice(0,4));year++){
        if(type==='CL'&&leaveSummary([...existing,proposed],year,employee.paid_leave_allowance,employee.casual_leave_allowance).balance.CL<0)throw new HttpError(409,'Insufficient CL balance for '+year+'.');
      }
      leaveId=await insertId('INSERT INTO hrms.leave_records (employee_id,leave_type,application_date,from_date,to_date,reason,approved_management,approved_hr) VALUES ($1,$2,$3,$4,$5,$6,TRUE,TRUE)',[r.employee_id,type,todayInIndia(),r.from_date,r.to_date,'Medical urgency: '+r.reason],c);
      }
    }
    await execute('UPDATE hrms.medical_leave_requests SET status=$1,leave_record_id=$2,reviewed_by=$3,reviewed_at=CURRENT_TIMESTAMP WHERE id=$4',[decision,leaveId,req.user.id,r.id],c);
    await event(r.id,req.user.id,decision==='Approved'&&!r.identity_verified?'Employee identity confirmed by HR; Approved':decision,c);
  });res.json({status:decision});
});
