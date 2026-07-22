import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';

function allowedOrigins(): Set<string> {
  return new Set(
    env.CORS_ALLOWED_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)
  );
}

export function corsAllowlist(req: Request, res: Response, next: NextFunction): void {
  const origin = req.header('origin');
  if (!origin) {
    next();
    return;
  }

  const origins = allowedOrigins();
  if (origins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key, X-Request-Id');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }

  if (req.method === 'OPTIONS') {
    res.status(origins.has(origin) ? 204 : 403).end();
    return;
  }

  next();
}
