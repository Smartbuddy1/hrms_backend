import { Router } from 'express';
import { execute, insertId, placeholders, rows, transaction } from '../config/db.js';
import { isHR, requireEmployeeAccess, requireHR } from '../middleware/auth.js';
import { duration, leaveSummary, monthBounds, odSummary, todayInIndia } from '../services/calendar.js';
import { choice, date, dateRange, HttpError, integer, missing, text, yesNo } from '../utils/validation.js';

export const attendance = Router();

export async function employeeRecords(module, { employeeId, first, last, limit } = {}, executor) {
  const isLeave = module === 'leave';
  const clauses = [];
  const values = [];
  if (employeeId) {
    values.push(employeeId);
    clauses.push('r.employee_id = $' + values.length);
  }
  if (first && last) {
    values.push(last, first);
    clauses.push(`r.from_date <= $${values.length - 1} AND r.to_date >= $${values.length}`);
  }
  const records = await rows(`SELECT r.*, e.full_name, e.designation, e.department, e.paid_leave_allowance, e.casual_leave_allowance FROM hrms.${isLeave ? 'leave_records' : 'od_records'} r
    JOIN hrms.employees e ON e.id = r.employee_id ${clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''}
    ORDER BY r.from_date DESC, r.id DESC ${limit ? 'LIMIT ' + limit : ''}`, values, executor);
  return records.map(record => ({ ...record, days: duration(record.from_date, record.to_date) }));
}

for (const module of ['leave', 'od']) {
  const isLeave = module === 'leave';
  const table = isLeave ? 'leave_records' : 'od_records';
  const columns = isLeave
    ? ['employee_id', 'from_date', 'to_date', 'approved_management', 'leave_type', 'application_date', 'reason', 'approved_hr']
    : ['employee_id', 'from_date', 'to_date', 'approved_management', 'site'];

  attendance.get('/' + module, async (req, res) => {
    const year = integer(req.query.year ?? todayInIndia().slice(0, 4), 'year', { min: 1000, max: 9998 });
    const first = monthBounds(year, 0)[0];
    const last = monthBounds(year, 11)[1];
    const requested = req.query.employee_id == null ? null : integer(req.query.employee_id, 'employee');
    if (requested) requireEmployeeAccess(req.user, requested);
    const employeeId = isHR(req.user) ? requested : req.user.employee_id;
    if (employeeId && !(await rows(`SELECT e.id FROM hrms.employees e WHERE e.id=$1 AND NOT EXISTS
      (SELECT 1 FROM hrms.resignations r WHERE r.employee_id=e.id AND r.handover='Complete' AND r.assets='Complete')`, [employeeId])).length) missing('Active employee not found.');
    const records = await employeeRecords(module, { employeeId, first, last });
    const [employee] = employeeId ? await rows('SELECT paid_leave_allowance, casual_leave_allowance FROM hrms.employees WHERE id=$1',[employeeId]) : [];
    const summary = employeeId ? (isLeave ? leaveSummary(records,year,employee.paid_leave_allowance,employee.casual_leave_allowance) : odSummary(records,year)) : null;
    if(isLeave){
      for(const group of Map.groupBy(records,r=>r.employee_id).values()){
        const usage=leaveSummary(group,year,group[0].paid_leave_allowance,group[0].casual_leave_allowance);
        for(const record of group)record.allocation=usage.allocations[record.id]||{CL:0,PL:0};
      }
    }
    res.json({ records, summary, year });
  });

  async function save(req, res) {
    const body = req.body ?? {};
    const employeeId = integer(body.employee_id, 'employee');
    const recordId = req.params.id ? integer(req.params.id, 'record') : null;
    const [from, to] = dateRange(body.from_date, body.to_date);
    const management = yesNo(body.approved_management, 'Management approval');
    const values = [employeeId, from, to, management];
    if (isLeave) values.push(
      choice(body.leave_type, 'leave type', ['CL', 'PL']), date(body.application_date, 'Application date'),
      text(body.reason, 'Leave reason', { max: 3000 }), yesNo(body.approved_hr, 'HR approval'),
    );
    else values.push(text(body.site, 'OD site'));
    const id = await transaction(async connection => {
      // Serialize leave writes for this employee so simultaneous submissions cannot
      // both pass the overlap check and double-count the same calendar days.
      if (!(await rows(`SELECT e.id FROM hrms.employees e WHERE e.id=$1 AND NOT EXISTS
        (SELECT 1 FROM hrms.resignations r WHERE r.employee_id=e.id AND r.handover='Complete' AND r.assets='Complete') FOR UPDATE`,
      [employeeId], connection)).length) missing('Active employee not found.');

      if (recordId && !(await rows(`SELECT id FROM hrms.${table} WHERE id=$1 FOR UPDATE`, [recordId], connection)).length) {
        missing('Record not found.');
      }

      if (isLeave) {
        const overlapValues = [employeeId, to, from];
        const excludeCurrent = recordId ? ` AND id <> $${overlapValues.push(recordId)}` : '';
        const [overlap] = await rows(`SELECT id FROM hrms.leave_records
          WHERE employee_id=$1 AND from_date <= $2 AND to_date >= $3${excludeCurrent}
          ORDER BY from_date, id LIMIT 1`, overlapValues, connection);
        if (overlap) {
          throw new HttpError(409, `These dates overlap leave record #${overlap.id}. Edit the existing record instead of adding overlapping leave.`);
        }
      }

      if (recordId) {
        const assignments = columns.map((column, index) => column + ' = $' + (index + 1));
        await execute(`UPDATE hrms.${table} SET ${assignments.join(', ')} WHERE id = $${columns.length + 1}`,
          [...values, recordId], connection);
        return recordId;
      }
      return insertId(`INSERT INTO hrms.${table} (${columns.join(', ')}) VALUES (${placeholders(columns.length).join(', ')})`, values, connection);
    });
    res.status(recordId ? 200 : 201).json({ id, days: duration(from, to) });
  }

  attendance.post('/' + module, requireHR, save);
  attendance.put('/' + module + '/:id', requireHR, save);
}
