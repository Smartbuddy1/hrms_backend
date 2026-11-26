import { HttpError, invalid } from '../utils/validation.js';
export const defaultWeights = { semantic: 0.4, skills: 0.35, experience: 0.15, education: 0.1 };
export const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export function validUuid(value, label) { if (!uuid(value)) invalid('Choose a valid ' + label + '.'); return value; }
export function criteriaSnapshot(row) {
  if (!row.job_description?.trim() || row.job_description.trim().length < 30) throw new HttpError(422, 'This position has no approved job description. Ask HR to configure its matching criteria.');
  if (row.job_description.length > 20000) invalid('Job description exceeds 20,000 characters.');
  const list = (value, limit) => Array.isArray(value) && value.length <= limit && value.every(x => typeof x === 'string' && x.trim().length > 0 && x.length <= 100);
  if (!list(row.required_skills, 100) || !list(row.education_requirements, 30)) invalid('Position skills or education criteria are invalid.');
  const years = row.experience_years == null ? null : Number(row.experience_years);
  if (years !== null && (!Number.isFinite(years) || years < 0 || years > 60)) invalid('Experience requirement must be between 0 and 60 years.');
  const weights = row.weights ?? defaultWeights;
  if (Object.keys(weights).length !== 4 || Object.keys(defaultWeights).some(key => typeof weights[key] !== 'number' || !Number.isFinite(weights[key]) || weights[key] < 0) || Math.abs(Object.values(weights).reduce((a,b) => a+b, 0) - 1) > 0.00001) invalid('Scoring weights must sum to 1 and include all four components.');
  if (weights.semantic <= 0) invalid('Semantic weight must be greater than zero.');
  return { designation: row.designation, job_description: row.job_description.trim(), required_skills: [...new Set(row.required_skills.map(x => x.trim()))],
    experience_years: years, education_requirements: row.education_requirements.map(x => x.trim()), weights };
}
