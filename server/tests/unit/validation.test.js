import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AppError,
  assertUuid,
  parseSeatIds,
  validateEmail,
  validateInt,
  validateIsoDate,
  validateString,
} from '../../src/utils/validation.js';

test('parseSeatIds deduplicates and sorts UUIDs deterministically', () => {
  const idB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const idA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  const result = parseSeatIds([idB, idA, idB]);
  assert.deepEqual(result, [idA, idB]);
});

test('parseSeatIds rejects empty arrays, SQL injection payloads, and oversized selections', () => {
  assert.throws(() => parseSeatIds([]), (err) => err instanceof AppError && err.statusCode === 400);
  assert.throws(
    () => parseSeatIds(["'; DROP TABLE seats; --"]),
    (err) => err instanceof AppError && err.statusCode === 400
  );

  const thirteenIds = Array.from({ length: 13 }, (_, idx) => {
    const hex = idx.toString(16).padStart(12, '0');
    return `11111111-1111-4111-8111-${hex}`;
  });
  assert.throws(
    () => parseSeatIds(thirteenIds),
    (err) => err instanceof AppError && err.code === 'TOO_MANY_SEATS'
  );
});

test('assertUuid blocks SQL injection payloads', () => {
  const payloads = [
    "'; DROP TABLE users; --",
    "' OR '1'='1",
    "' UNION SELECT password_hash FROM users --",
    '1; UPDATE users SET role = admin',
  ];

  for (const payload of payloads) {
    assert.throws(
      () => assertUuid(payload, 'eventId'),
      (err) => err instanceof AppError && err.code === 'INVALID_UUID'
    );
  }
});

test('validateEmail normalizes valid email and rejects invalid inputs', () => {
  assert.equal(validateEmail('  Maya.Lin@Example.COM '), 'maya.lin@example.com');
  assert.throws(() => validateEmail('not-an-email'), AppError);
  assert.throws(() => validateEmail(''), AppError);
});

test('validateString, validateInt, and validateIsoDate enforce bounds', () => {
  assert.equal(validateString('  Midnight Show  ', 'Title', { min: 3, max: 50 }), 'Midnight Show');
  assert.throws(() => validateString('ab', 'Title', { min: 3 }), AppError);
  assert.equal(validateInt('10', 'rowsCount', { min: 1, max: 26 }), 10);
  assert.throws(() => validateInt(99, 'rowsCount', { min: 1, max: 26 }), AppError);
  assert.match(validateIsoDate('2027-06-01T19:00:00Z'), /^2027-06-01T19:00:00/);
  assert.throws(() => validateIsoDate('invalid-date'), AppError);
});
