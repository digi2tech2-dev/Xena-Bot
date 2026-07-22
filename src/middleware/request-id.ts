import { randomUUID } from 'node:crypto';
import { NextFunction, Request, Response } from 'express';

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = req.header('x-request-id')?.trim() || `req_${randomUUID()}`;
  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);
  next();
}
