import { Router } from 'express';
import { placeholders, rows, transaction } from '../config/db.js';
import { isHR } from '../middleware/auth.js';
import { checklistFor, visibleToEmployee } from '../services/checklist.js';
import { leaveSummary, monthBounds, odSummary, todayInIndia, weekContaining } from '../services/calendar.js';
import { employeeRecords } from './attendance.js';

export const dashboard = Router();

dashboard.get('/', async (req, res) => {
  const today = todayInIndia();
  const role = req.user.role;
  const data = await transaction(connection => isHR(req.user)
    ? hrDashboard(connection, today) : employeeDashboard(connection, today, req.user.employee_id), { snapshot: true });
  res.json({ role, today, ...data });
});

async function hrDashboard(connection, today) {
  const [monday, sunday] = weekContaining(today);
  const [counts] = await rows(`SELECT
    (SELECT COUNT(*) FROM hrms.employees e WHERE e.record_type='Employee' AND NOT EXISTS (SELECT 1 FROM hrms.resignations r WHERE r.employee_id=e.id AND r.handover='Complete' AND r.assets='Complete')) AS employees,
    (SELECT COUNT(*) FROM hrms.employees e WHERE e.record_type='Worker' AND NOT EXISTS (SELECT 1 FROM hrms.resignations r WHERE r.employee_id=e.id AND r.handover='Complete' AND r.assets='Complete')) AS workers,
    (SELECT COUNT(*) FROM hrms.employees e WHERE e.record_type='Intern' AND NOT EXISTS (SELECT 1 FROM hrms.resignations r WHERE r.employee_id=e.id AND r.handover='Complete' AND r.assets='Complete')) AS interns,
    (SELECT COUNT(*) FROM hrms.candidates WHERE interview_date BETWEEN $1 AND $2) AS interviews,
    (SELECT COUNT(DISTINCT employee_id) FROM hrms.od_records
      WHERE approved_management = TRUE AND CAST($3 AS DATE) BETWEEN from_date AND to_date) AS on_site`,
  [monday, sunday, today], connection);
  const pendingRequests = await rows(`SELECT r.id,e.full_name,r.from_date,r.to_date,r.category,r.reason
    FROM hrms.medical_leave_requests r JOIN hrms.employees e ON e.id=r.employee_id
    WHERE r.status='Pending' ORDER BY r.submitted_at DESC,r.id DESC`, [], connection);
  counts.pending_leave_requests = pendingRequests.length;
  const employees = await rows(`SELECT e.id,e.full_name,e.previous_employment,e.pf_applicable,e.esic_applicable,
    (EXTRACT(MONTH FROM e.birth_date) = EXTRACT(MONTH FROM CAST($1 AS DATE))
     AND EXTRACT(DAY FROM e.birth_date) = EXTRACT(DAY FROM CAST($1 AS DATE))) AS birthday_today
    FROM hrms.employees e WHERE NOT EXISTS
    (SELECT 1 FROM hrms.resignations r WHERE r.employee_id=e.id AND r.handover='Complete' AND r.assets='Complete')
    ORDER BY e.full_name, e.id`, [today], connection);
  const birthdays = employees.filter(employee => employee.birthday_today).map(({ id, full_name }) => ({ id, full_name }));
  const documentTypes = await rows('SELECT DISTINCT employee_id, kind FROM hrms.private_files WHERE employee_id IS NOT NULL', [], connection);
  const byEmployee = Map.groupBy(documentTypes, file => file.employee_id);
  counts.pending = employees.reduce((total, employee) => total + checklistFor(employee, byEmployee.get(employee.id) || [])
    .filter(item => item.required && item.status === 'Pending').length, 0);
  const recent = await rows(`SELECT * FROM (
      SELECT c.created_at AS activity_at, c.full_name, 'Recruitment' AS module, 'Interview scheduled' AS activity, c.id AS subject_id, NULL::TEXT AS record_type
        FROM hrms.candidates c
      UNION ALL
      SELECT p.uploaded_at, e.full_name, 'Onboarding', 'Document uploaded', e.id, e.record_type
        FROM hrms.private_files p JOIN hrms.employees e ON e.id = p.employee_id WHERE p.kind NOT IN ('photo', 'signature')
      UNION ALL
      SELECT e.created_at, COALESCE(e.full_name, e.record_type || ' #' || e.id), 'Employee Master',
        CASE e.record_type WHEN 'Worker' THEN 'Worker added' WHEN 'Intern' THEN 'Intern added' ELSE 'Employee added' END,
        e.id, e.record_type FROM hrms.employees e
      UNION ALL
      SELECT l.updated_at, COALESCE(e.full_name, e.record_type || ' #' || e.id), 'Leave Management', CONCAT(l.leave_type, ' leave recorded'), e.id, e.record_type
        FROM hrms.leave_records l JOIN hrms.employees e ON e.id = l.employee_id
      UNION ALL
      SELECT o.updated_at, COALESCE(e.full_name, e.record_type || ' #' || e.id), 'Outdoor Duty', 'Site visit recorded', e.id, e.record_type
        FROM hrms.od_records o JOIN hrms.employees e ON e.id = o.employee_id
    ) AS activity_log ORDER BY activity_at DESC, subject_id DESC, module LIMIT 6`, [], connection);
  return { counts, recent, birthdays, pendingRequests };
}

async function employeeDashboard(connection, today, employeeId) {
  const [employee]=await rows('SELECT paid_leave_allowance, casual_leave_allowance FROM hrms.employees WHERE id=$1',[employeeId],connection);
  const [year, month] = today.split('-').map(Number);
  const range = { employeeId, first: monthBounds(year, 0)[0], last: monthBounds(year, 11)[1] };
  const leave = await employeeRecords('leave', range, connection);
  const od = await employeeRecords('od', range, connection);
  const [documents] = await rows(`SELECT COUNT(*) AS total FROM hrms.private_files WHERE employee_id = $1
    AND kind IN (${placeholders(visibleToEmployee.length, 1).join(', ')})`, [employeeId, ...visibleToEmployee], connection);
  const recentLeave = await employeeRecords('leave', { employeeId, limit: 6 }, connection);
  const recentOD = await employeeRecords('od', { employeeId, limit: 6 }, connection);
  const recent = [...recentLeave, ...recentOD].sort((left, right) => right.from_date.localeCompare(left.from_date)).slice(0, 6);
  return {
    balance: leaveSummary(leave, year,employee.paid_leave_allowance,employee.casual_leave_allowance).balance,
    od_days: odSummary(od, year).months[month - 1].days,
    documents: documents.total,
    recent,
  };
}
