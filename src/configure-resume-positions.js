// Administrative provisioning only. No job-creation UI and no invented criteria.
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { db, rows, execute, transaction } from './config/db.js';
import { criteriaSnapshot } from './services/resume-criteria.js';
try {
  const [mode, path] = process.argv.slice(2);
  if (!['--sync','--import'].includes(mode) || mode==='--import' && !path) throw new Error('Use --sync or --import path-to-approved-criteria.json.');
  if (process.env.DB_ENGINE !== 'postgres') throw new Error('Resume Matching requires the configured PostgreSQL connection.');
  const designations = await rows(`SELECT DISTINCT trim(designation) COLLATE "default" AS designation FROM hrms.employees
    UNION SELECT DISTINCT trim(designation) COLLATE "default" FROM hrms.candidates`);
  if (mode === '--sync') {
    let count = 0;
    for (const { designation } of designations) if (designation) count += await execute('INSERT INTO hrms.resume_position_criteria (id,designation) VALUES ($1,$2) ON CONFLICT (designation) DO NOTHING',[randomUUID(),designation]);
    console.log(`Registered ${count} existing designation(s). No JD, skills or example criteria were invented.`);
  } else {
    const entries = JSON.parse(await readFile(path,'utf8'));
    if (!Array.isArray(entries) || !entries.length) throw new Error('Criteria file must contain a non-empty JSON array.');
    const allowed = new Set(designations.map(r=>r.designation));
    const seen = new Set();
    for (const entry of entries) {
      if (!allowed.has(entry.designation) || seen.has(entry.designation)) throw new Error('Each criteria entry must reference one distinct existing designation.');
      seen.add(entry.designation); criteriaSnapshot(entry);
    }
    await transaction(async connection => {
      for (const entry of entries) {
        const criteria = criteriaSnapshot(entry);
        const [existing] = await rows('SELECT id,job_description FROM hrms.resume_position_criteria WHERE designation=$1 FOR UPDATE',[entry.designation],connection);
        if (existing?.job_description) throw new Error('Existing approved criteria would be overwritten. Review and update that position explicitly instead.');
        if (!existing) await execute('INSERT INTO hrms.resume_position_criteria (id,designation) VALUES ($1,$2)',[randomUUID(),entry.designation],connection);
        await execute('UPDATE hrms.resume_position_criteria SET job_description=$1,required_skills=$2,experience_years=$3,education_requirements=$4,weights=$5,updated_at=CURRENT_TIMESTAMP WHERE designation=$6',
          [criteria.job_description,JSON.stringify(criteria.required_skills),criteria.experience_years,JSON.stringify(criteria.education_requirements),JSON.stringify(criteria.weights),entry.designation],connection);
      }
    });
    console.log(`Imported ${entries.length} approved criteria record(s); existing criteria were not overwritten.`);
  }
} catch(error) { console.error(error.code || error.message); process.exitCode=1; }
finally { await db.end(); }
