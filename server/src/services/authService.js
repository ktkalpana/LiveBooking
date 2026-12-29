import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { query as defaultQuery } from '../config/db.js';
import { AppError, validateEmail, validateString } from '../utils/validation.js';

// Precomputed dummy bcrypt hash to mitigate user-enumeration timing attacks on unknown emails
const DUMMY_PASSWORD_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8uP2f8n/WQfX8v8H6fL6uA4y5Y0e1a';

function toUserDto(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    createdAt: row.created_at,
  };
}

export function signToken(user, { jwtSecret, jwtExpiresIn }) {
  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
    },
    jwtSecret,
    {
      algorithm: 'HS256',
      expiresIn: jwtExpiresIn,
    }
  );
}

export function createAuthService({
  jwtSecret,
  jwtExpiresIn = '24h',
  bcryptRounds = 10,
  queryFn = defaultQuery,
}) {
  if (!jwtSecret) {
    throw new Error('jwtSecret is required for authService');
  }

  async function register({ name, email, password }) {
    const cleanName = validateString(name, 'Name', { min: 2, max: 120 });
    const cleanEmail = validateEmail(email);

    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      throw new AppError(
        400,
        'Password must be between 8 and 128 characters',
        'INVALID_PASSWORD'
      );
    }

    const passwordHash = await bcrypt.hash(password, bcryptRounds);

    try {
      // Explicit column allowlist; role is ALWAYS 'user' for self-registration
      const result = await queryFn(
        `INSERT INTO users (name, email, password_hash, role)
         VALUES ($1, $2, $3, 'user')
         RETURNING id, name, email, role, created_at`,
        [cleanName, cleanEmail, passwordHash]
      );

      const user = toUserDto(result.rows[0]);
      const token = signToken(user, { jwtSecret, jwtExpiresIn });
      return { user, token };
    } catch (error) {
      if (error && error.code === '23505') {
        throw new AppError(409, 'An account with this email already exists', 'EMAIL_EXISTS');
      }
      throw error;
    }
  }

  async function login({ email, password }) {
    const cleanEmail = validateEmail(email);
    if (typeof password !== 'string' || password.length === 0) {
      throw new AppError(400, 'Password is required', 'INVALID_INPUT');
    }

    const result = await queryFn(
      'SELECT id, name, email, password_hash, role, created_at FROM users WHERE email = $1',
      [cleanEmail]
    );

    if (result.rowCount === 0) {
      await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
      throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const row = result.rows[0];
    const matches = await bcrypt.compare(password, row.password_hash);
    if (!matches) {
      throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const user = toUserDto(row);
    const token = signToken(user, { jwtSecret, jwtExpiresIn });
    return { user, token };
  }

  return {
    register,
    login,
  };
}
