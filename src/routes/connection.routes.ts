import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { apiKeyAuth } from '../middleware/api-key-auth.js';
import { rateLimit } from '../middleware/rate-limit.js';
import { validate } from '../middleware/validate.js';
import { ConnectionController } from '../controllers/connection.controller.js';
import { env } from '../config/env.js';

const challengeBody = z.object({
  connectionId: z.string().startsWith('con_').optional(),
  displayName: z.string().min(1).max(100),
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(300)
});

const verifyBody = z.object({
  connectionId: z.string().startsWith('con_'),
  code: z.string().min(1).max(20)
});

const connectionParam = z.object({
  connectionId: z.string().startsWith('con_')
});

const targetProfileParam = z.object({
  connectionId: z.string().startsWith('con_'),
  targetUid: z.string().min(1).max(50).regex(/^\d+$/)
});

function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };
}

export function connectionRoutes(controller: ConnectionController): Router {
  const router = Router();
  const authLimiter = rateLimit({ windowMs: env.RATE_LIMIT_WINDOW_MS, max: env.AUTH_RATE_LIMIT_MAX, keyPrefix: 'auth' });
  router.post('/challenge', apiKeyAuth, authLimiter, validate({ body: challengeBody }), asyncHandler(controller.challenge));
  router.post('/verify', apiKeyAuth, authLimiter, validate({ body: verifyBody }), asyncHandler(controller.verify));
  router.get(
    '/:connectionId/users/:targetUid',
    apiKeyAuth,
    validate({ params: targetProfileParam }),
    asyncHandler(controller.getTargetProfile)
  );
  router.get('/:connectionId/balance', apiKeyAuth, validate({ params: connectionParam }), asyncHandler(controller.getBalance));
  router.get('/:connectionId', apiKeyAuth, validate({ params: connectionParam }), asyncHandler(controller.get));
  return router;
}
