import jwt from 'jsonwebtoken';
import { AppError } from '../utils/validation.js';
import { query as defaultQuery } from '../config/db.js';

function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') {
    return null;
  }
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return null;
  }
  return token.trim();
}

/**
 * Creates authentication and RBAC middleware bound to explicit config/query deps.
 */
export function createAuthMiddleware({ jwtSecret, queryFn = defaultQuery }) {
  if (!jwtSecret) {
    throw new Error('jwtSecret is required to initialize auth middleware');
  }

  async function verifyAndLoadUser(token) {
    let payload;
    try {
      payload = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
    } catch {
      throw new AppError(401, 'Invalid or expired authentication token', 'UNAUTHORIZED');
    }

    if (!payload || typeof payload.sub !== 'string') {
      throw new AppError(401, 'Invalid token payload', 'UNAUTHORIZED');
    }

    const result = await queryFn(
      'SELECT id, name, email, role, created_at FROM users WHERE id = $1',
      [payload.sub]
    );
    if (result.rowCount === 0) {
      throw new AppError(401, 'Authenticated user no longer exists', 'UNAUTHORIZED');
    }

    const row = result.rows[0];
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      createdAt: row.created_at,
    };
  }

  async function authenticate(req, _res, next) {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        throw new AppError(401, 'Authentication token is required', 'UNAUTHORIZED');
      }
      req.user = await verifyAndLoadUser(token);
      next();
    } catch (error) {
      next(error);
    }
  }

  async function optionalAuthenticate(req, _res, next) {
    try {
      const token = extractBearerToken(req);
      if (token) {
        req.user = await verifyAndLoadUser(token);
      }
      next();
    } catch {
      // Optional auth ignores invalid tokens so public routes stay browsable
      req.user = null;
      next();
    }
  }

  function requireRole(...allowedRoles) {
    return (req, _res, next) => {
      if (!req.user) {
        return next(new AppError(401, 'Authentication is required', 'UNAUTHORIZED'));
      }
      if (!allowedRoles.includes(req.user.role)) {
        return next(
          new AppError(403, 'You do not have permission to perform this action', 'FORBIDDEN')
        );
      }
      return next();
    };
  }

  return {
    authenticate,
    optionalAuthenticate,
    requireRole,
  };
}
