import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { logger } from '../config/logger.js';
import { AppError, ErrorCodes } from '../utils/errors.js';

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  void _next;
  const requestId = req.requestId ?? `req_unknown`;

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: ErrorCodes.VALIDATION_FAILED,
        message: 'Invalid request.',
        requestId
      }
    });
    return;
  }

  if (err instanceof AppError) {
    if (err.statusCode >= 500) logger.error({ err, requestId }, 'request failed');
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        requestId
      }
    });
    return;
  }

  logger.error({ err, requestId }, 'unexpected error');
  res.status(500).json({
    error: {
      code: ErrorCodes.INTERNAL,
      message: 'Internal server error.',
      requestId
    }
  });
}
