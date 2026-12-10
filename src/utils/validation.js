export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const invalid = message => { throw new HttpError(400, message); };
export const missing = message => { throw new HttpError(404, message); };

export function text(value, label, { required = true, max = 160 } = {}) {
  if (value == null || value === '') {
    if (!required) return null;
    invalid(`${label} is required.`);
  }
  if (typeof value !== 'string' || value.trim().length > max) invalid(`${label} must be at most ${max} characters.`);
  const trimmed = value.trim();
  if (required && !trimmed) invalid(`${label} is required.`);
  return trimmed || null;
}

export function choice(value, label, choices, required = true) {
  if (!required && (value == null || value === '')) return null;
  if (!choices.includes(value)) invalid(`Choose a valid value for ${label}.`);
  return value;
}

export function yesNo(value, label) {
  return choice(value, label, [true, false]);
}

export function checked(value, label) {
  return value == null ? false : yesNo(value, label);
}

export function mobile(value, label = 'Mobile number', required = true) {
  const input = text(value, label, { required, max: 24 });
  if (input === null) return null;
  const digits = input.replace(/[\s()-]/g, '').replace(/^\+91(?=\d{10}$)/, '');
  if (!/^\+?\d{10,15}$/.test(digits)) invalid(`Enter a valid ${label.toLowerCase()}.`);
  return digits;
}

export function email(value, required = true) {
  const input = text(value, 'Email', { required, max: 254 });
  if (input && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input)) invalid('Enter a valid email address.');
  return input;
}

export function employeeFullName(value, required = true) {
  const name = text(value, 'Full name', { required });
  if (name === null) return null;
  const words = name.split(/\s+/u);
  if (words.length !== 3 || words.some(word => !/^[\p{L}\p{M}]+(?:['’.-][\p{L}\p{M}]+)*\.?$/u.test(word))) {
    invalid('Enter exactly 3 name words using letters (first, middle and last name).');
  }
  return words.join(' ');
}

export function integer(value, label, { min = 1, max = 4294967295 } = {}) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(number) || number < min || number > max) invalid(`Enter a valid ${label}.`);
  return number;
}

export function date(value, label, required = true) {
  if (!required && (value == null || value === '')) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1000-01-01' || value > '9998-12-31') {
    invalid(`Enter a valid ${label.toLowerCase()}.`);
  }
  const parsed = new Date(value + 'T00:00:00Z');
  if (isNaN(parsed) || parsed.toISOString().slice(0, 10) !== value) invalid(`Enter a valid ${label.toLowerCase()}.`);
  return value;
}

export function dateRange(from, to) {
  const start = date(from, 'From date');
  const end = date(to, 'To date');
  if (start > end) invalid('To date must be on or after From date.');
  return [start, end];
}
