import { Request, Response } from 'express';
import { RechargeService } from '../services/recharge.service.js';

export class RechargeController {
  constructor(private readonly service: RechargeService) {}

  create = async (req: Request, res: Response): Promise<void> => {
    const idempotencyKey = req.header('idempotency-key')?.trim() ?? '';
    const result = await this.service.create(req.client!.id, { ...req.body, idempotencyKey });
    res.locals.rechargePublicId = result.id;
    res.locals.connectionPublicId = result.connectionId;
    res.json({ data: result, requestId: req.requestId });
  };

  get = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.get(req.client!.id, req.params.rechargeId as string);
    res.locals.rechargePublicId = result.id;
    res.locals.connectionPublicId = result.connectionId;
    res.json({ data: result, requestId: req.requestId });
  };
}
