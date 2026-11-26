import assert from 'node:assert/strict';
import { test } from 'node:test';
import { duration, leaveSummary, odSummary, todayInIndia, weekContaining } from '../src/services/calendar.js';
import { checklistFor } from '../src/services/checklist.js';
import { hashPassword, verifyPassword } from '../src/services/credentials.js';
import { dateRange } from '../src/utils/validation.js';

test('leave counts inclusive calendar days only when both approval fields are Yes', () => {
  const entry = { from_date: '2026-10-12', to_date: '2026-10-13', leave_type: 'CL', approved_management: 1, approved_hr: 0 };
  assert.deepEqual(leaveSummary([entry], 2026).balance, { CL: 6, PL: 6 });
  const approved = { ...entry, approved_hr: 1 };
  assert.deepEqual(leaveSummary([approved], 2026).balance, { CL: 4, PL: 6 });
  const pl = { ...approved, leave_type: 'PL', to_date: approved.from_date };
  assert.equal(duration(pl.from_date, pl.to_date), 1);
  assert.deepEqual(leaveSummary([approved, pl], 2026).balance, { CL: 4, PL: 5 });
  assert.deepEqual(leaveSummary([{ ...approved, approved_management: 0 }, pl], 2026).balance, { CL: 6, PL: 5 });
});

test('leave allocates December and January to different annual balances', () => {
  const record = { from_date: '2026-12-30', to_date: '2027-01-02', leave_type: 'PL', approved_management: 1, approved_hr: 1 };
  const december = leaveSummary([record], 2026);
  const january = leaveSummary([record], 2027);
  assert.equal(december.months[11].PL, 2);
  assert.equal(january.months[0].PL, 2);
  assert.equal(december.balance.PL, 4);
  assert.equal(january.balance.PL, 4);
});

test('OD allocates a cross-month record without modifying leave', () => {
  const visit = { from_date: '2026-11-30', to_date: '2026-12-02', approved_management: 1 };
  const summary = odSummary([visit], 2026);
  assert.equal(summary.months[10].days, 1);
  assert.equal(summary.months[11].days, 2);
  assert.equal(summary.total, 3);
  assert.deepEqual(leaveSummary([], 2026).balance, { CL: 6, PL: 6 });
});

test('date validation rejects reversed dates and unrecognized calendar dates', () => {
  assert.throws(() => dateRange('2026-12-01', '2026-11-30'), /on or after/);
  assert.throws(() => dateRange('2026-02-29', '2026-03-01'), /valid from date/);
  assert.deepEqual(dateRange('2028-02-29', '2028-02-29'), ['2028-02-29', '2028-02-29']);
});

test('dashboard date and interview week follow the India calendar', () => {
  assert.equal(todayInIndia(new Date('2026-11-19T19:00:00Z')), '2026-11-20');
  assert.deepEqual(weekContaining('2027-01-01'), ['2026-12-28', '2027-01-03']);
});

test('onboarding checklist respects applicability, uploads, and optional categories', () => {
  const checklist = checklistFor({ previous_employment: true, pf_applicable: true }, [{ kind: 'bank_proof' }]);
  const pending = checklist.filter(item => item.required && item.status === 'Pending').map(item => item.kind);
  assert.deepEqual(pending, ['resume', 'aadhaar', 'pan', 'education', 'experience_letter', 'salary_slip', 'pf']);
  assert.equal(checklist.find(item => item.kind === 'education').max, 5);
});

test('passwords use independent salts and can be verified locally', async () => {
  const password = 'fictional-test-only';
  const first = await hashPassword(password);
  assert.equal(first.length, 161);
  assert.notEqual(first, await hashPassword(password));
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword('incorrect', first), false);
  assert.equal(await verifyPassword(password, null), false);
});
