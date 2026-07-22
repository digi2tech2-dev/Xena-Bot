import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { apiKeyAuth } from '../middleware/api-key-auth.js';
import { rateLimit } from '../middleware/rate-limit.js';
import { validate } from '../middleware/validate.js';
import { RechargeController } from '../controllers/recharge.controller.js';
import { env } from '../config/env.js';

const rechargeBody = z.object({
  connectionId: z.string().startsWith('con_'),
  targetUid: z.string().min(1).max(50).regex(/^\d+$/),
  amount: z.number().int().positive(),
  clientReference: z.string().min(1).max(100).optional()
});

const rechargeParam = z.object({
  rechargeId: z.string().startsWith('rch_')
});

function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };
}

export function rechargeRoutes(controller: RechargeController): Router {
  const router = Router();
  const rechargeLimiter = rateLimit({ windowMs: env.RATE_LIMIT_WINDOW_MS, max: env.RECHARGE_RATE_LIMIT_MAX, keyPrefix: 'recharge' });
  router.post(
    '/',
    apiKeyAuth,
    rechargeLimiter,
    validate({
      body: rechargeBody,
      headers: z.object({
        'idempotency-key': z.string().min(1).max(150)
      }).passthrough()
    }),
    asyncHandler(controller.create)
  );
  router.get('/:rechargeId', apiKeyAuth, validate({ params: rechargeParam }), asyncHandler(controller.get));
  return router;
}
