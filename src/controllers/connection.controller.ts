import { Request, Response } from 'express';
import { ConnectionService } from '../services/connection.service.js';

export class ConnectionController {
  constructor(private readonly service: ConnectionService) {}

  challenge = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.startChallenge(req.client!.id, req.body);
    res.locals.connectionPublicId = result.connectionId;
    res.json({ data: result, requestId: req.requestId });
  };

  verify = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.verify(req.client!.id, req.body);
    res.locals.connectionPublicId = result.connectionId;
    res.json({ data: result, requestId: req.requestId });
  };

  get = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.get(req.client!.id, req.params.connectionId as string);
    res.locals.connectionPublicId = result.connectionId;
    res.json({ data: result, requestId: req.requestId });
  };

  getTargetProfile = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.getTargetProfile(req.client!.id, {
      connectionId: req.params.connectionId as string,
      targetUid: req.params.targetUid as string
    });
    res.locals.connectionPublicId = req.params.connectionId;
    res.json({ data: result, requestId: req.requestId });
  };

  getBalance = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.getBalance(req.client!.id, req.params.connectionId as string);
    res.locals.connectionPublicId = req.params.connectionId;
    res.json({ data: result, requestId: req.requestId });
  };
}
