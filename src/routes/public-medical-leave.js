import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import Busboy from 'busboy';
import { createHash } from 'node:crypto';
import { rows,execute } from '../config/db.js';
import { HttpError,dateRange,integer,text,missing } from '../utils/validation.js';
import { validUuid } from '../services/resume-criteria.js';
import { duration } from '../services/calendar.js';
import { validateFile } from '../services/uploads.js';
import { storeDocument } from '../services/document-storage.js';
import { requireActiveEmployee } from '../services/employee-status.js';

export const publicMedicalLeave=Router();
publicMedicalLeave.use(rateLimit({windowMs:15*60000,limit:30,message:{message:'Too many requests. Please try again in 15 minutes.'}}));
publicMedicalLeave.post('/employee',async(req,res)=>{
  const name=text(req.body?.name,'Employee full name').replace(/\s+/g,' ');
  if(name.length<3)throw new HttpError(400,'Enter the employee full name.');
  // Exact-name search only; no public directory or sensitive profile data.
  const people=await rows(`SELECT e.id,e.full_name,e.department,e.designation FROM hrms.employees e
    WHERE lower(trim(e.full_name) COLLATE "default")=lower($1) AND NOT EXISTS
    (SELECT 1 FROM hrms.resignations r WHERE r.employee_id=e.id AND r.handover='Complete' AND r.assets='Complete') ORDER BY e.id LIMIT 10`,[name]);
  res.json(people);
});

function parse(req){return new Promise((resolve,reject)=>{
  let parser,file,failure;const fields={};
  const fail=message=>{failure ||= new HttpError(400,message);};
  try{parser=Busboy({headers:req.headers,limits:{files:1,fileSize:8*1024*1024,fields:7,fieldSize:12000,parts:9}});}catch{return reject(new HttpError(400,'Submit a form with one medical report.'));}
  parser.on('field',(name,value,info)=>{
    if(!['employee_id','employee_name','from_date','to_date','reason','remarks','request_id'].includes(name)||Object.hasOwn(fields,name)||info.valueTruncated)return fail('Invalid or duplicate form field.');
    fields[name]=value;
  });
  parser.on('file',(name,stream,info)=>{
    if(name!=='report'||!info.filename){stream.resume();return fail('Choose one medical report.');}
    const chunks=[];stream.on('data',data=>chunks.push(data));stream.on('limit',()=>fail('Medical report must be no larger than 8 MiB.'));
    stream.on('error',()=>fail('Medical report could not be read.'));
    stream.on('end',()=>{file={file_name:info.filename,content:Buffer.concat(chunks)};});
  });
  for(const event of ['filesLimit','fieldsLimit','partsLimit'])parser.on(event,()=>fail('Submit one medical report and the required fields.'));
  parser.on('error',()=>reject(new HttpError(400,'Invalid upload.')));req.on('aborted',()=>reject(new HttpError(400,'Upload interrupted.')));
  parser.on('close',()=>{if(failure)return reject(failure);if(!file?.content.length)return reject(new HttpError(400,'A non-empty medical report is required.'));resolve({fields,file});});
  req.pipe(parser);
});}
publicMedicalLeave.post('/submit',rateLimit({windowMs:60*60000,limit:10,message:{message:'Submission limit reached. Please contact HR or try again later.'}}),async(req,res)=>{
  const {fields:body,file:raw}=await parse(req);
  const file=await validateFile(raw,'onboarding');
  const id=validUuid(body.request_id,'request'),employee=integer(body.employee_id,'employee');
  const name=text(body.employee_name,'Employee name');
  const [from,to]=dateRange(body.from_date,body.to_date);
  if(duration(from,to)>366)throw new HttpError(400,'A request may cover up to 366 days.');
  const reason=text(body.reason,'Medical urgency reason',{max:3000}),remarks=text(body.remarks,'Remarks',{required:false,max:3000});
  const digest=createHash('sha256').update(JSON.stringify([employee,name,from,to,reason,remarks])).update(file.content).digest('hex');
  await storeDocument(file,async(key,c)=>{
    const [person]=await rows('SELECT full_name FROM hrms.employees WHERE id=$1 FOR UPDATE',[employee],c);
    if(!person||person.full_name!==name)missing('Employee details changed. Find the employee again.');
    const [prior]=await rows('SELECT submission_hash FROM hrms.medical_leave_requests WHERE id=$1',[id],c);
    if(prior){if(prior.submission_hash!==digest)throw new HttpError(409,'This request was already submitted with different details. Start a new form.');return null;}
    await requireActiveEmployee(employee, c, 'This employee has completed their exit. A new leave request cannot be submitted.');
    await execute(`INSERT INTO hrms.medical_leave_requests
      (id,employee_id,from_date,to_date,reason,remarks,status,submitted_at,report_object_key,report_name,report_mime,submission_hash,identity_verified)
      VALUES ($1,$2,$3,$4,$5,$6,'Pending',CURRENT_TIMESTAMP,$7,$8,$9,$10,FALSE)`,[id,employee,from,to,reason,remarks,key,file.file_name,file.mime_type,digest],c);
    await execute("INSERT INTO hrms.medical_leave_events (request_id,actor_id,event) VALUES ($1,NULL,'Public medical leave request submitted; employee identity not verified')",[id],c);
    return id;
  });
  res.status(201).json({id,message:'Medical leave request submitted. Awaiting HR approval.'});
});
