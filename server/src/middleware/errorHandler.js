import { AppError } from '../utils/validation.js';

export function notFoundHandler(req, res) {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} not found`,
    },
  });
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    });
  }

  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body',
      },
    });
  }

  // PostgreSQL constraint violations mapped safely without leaking schema internals
  if (err && typeof err.code === 'string') {
    if (err.code === '23505') {
      return res.status(409).json({
        error: {
          code: 'CONFLICT',
          message: 'Resource conflict: record already exists or seat is no longer available',
        },
      });
    }
    if (err.code === '23503' || err.code === '23514' || err.code === '22P02') {
      return res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: 'Invalid reference or input constraint violation',
        },
      });
    }
  }

  console.error('Unhandled server error:', err);
  return res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred',
    },
  });
}
