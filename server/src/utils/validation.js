const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class AppError extends Error {
  constructor(statusCode, message, code = 'APP_ERROR', details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function isUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

export function assertUuid(value, fieldName = 'id') {
  if (!isUuid(value)) {
    throw new AppError(400, `${fieldName} must be a valid UUID`, 'INVALID_UUID');
  }
  return value;
}

export function validateEmail(value) {
  if (typeof value !== 'string') {
    throw new AppError(400, 'Email is required', 'INVALID_EMAIL');
  }
  const normalized = value.trim().toLowerCase();
  if (!normalized || normalized.length > 255 || !EMAIL_REGEX.test(normalized)) {
    throw new AppError(400, 'Please enter a valid email address', 'INVALID_EMAIL');
  }
  return normalized;
}

export function validateString(value, fieldName, { min = 1, max = 200, allowEmpty = false } = {}) {
  if (typeof value !== 'string') {
    if (allowEmpty && (value === undefined || value === null)) {
      return '';
    }
    throw new AppError(400, `${fieldName} must be a string`, 'INVALID_INPUT');
  }
  const trimmed = value.trim();
  if (!allowEmpty && trimmed.length < min) {
    throw new AppError(
      400,
      `${fieldName} must be at least ${min} characters`,
      'INVALID_INPUT'
    );
  }
  if (trimmed.length > max) {
    throw new AppError(
      400,
      `${fieldName} must be at most ${max} characters`,
      'INVALID_INPUT'
    );
  }
  return trimmed;
}

export function validateInt(value, fieldName, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new AppError(
      400,
      `${fieldName} must be an integer between ${min} and ${max}`,
      'INVALID_INPUT'
    );
  }
  return num;
}

export function validateIsoDate(value, fieldName = 'startsAt') {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError(400, `${fieldName} must be a valid ISO timestamp`, 'INVALID_DATE');
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(400, `${fieldName} must be a valid date`, 'INVALID_DATE');
  }
  return parsed.toISOString();
}

export function parseSeatIds(seatIds, maxSeats = 12) {
  if (!Array.isArray(seatIds) || seatIds.length === 0) {
    throw new AppError(400, 'At least one seatId must be selected', 'INVALID_SEATS');
  }

  const unique = Array.from(new Set(seatIds));
  if (unique.length > maxSeats) {
    throw new AppError(
      400,
      `You can select at most ${maxSeats} seats in a single request`,
      'TOO_MANY_SEATS'
    );
  }

  for (const id of unique) {
    assertUuid(id, 'seatId');
  }

  // Deterministic ordering guarantees lock acquisition order across transactions (deadlock-free)
  return unique.sort((a, b) => a.localeCompare(b));
}

export function parseOptionalUuidArray(values, fieldName = 'holdIds', maxItems = 12) {
  if (values === undefined || values === null) {
    return null;
  }
  if (!Array.isArray(values) || values.length === 0) {
    throw new AppError(400, `${fieldName} must be a non-empty array when provided`, 'INVALID_INPUT');
  }
  const unique = Array.from(new Set(values));
  if (unique.length > maxItems) {
    throw new AppError(400, `${fieldName} cannot exceed ${maxItems} items`, 'INVALID_INPUT');
  }
  for (const id of unique) {
    assertUuid(id, fieldName);
  }
  return unique.sort((a, b) => a.localeCompare(b));
}
