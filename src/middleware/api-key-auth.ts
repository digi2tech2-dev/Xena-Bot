import { NextFunction, Request, Response } from 'express';
import { ClientModel } from '../models/client.model.js';
import { hashApiKey, verifyApiKey } from '../utils/api-key.js';
import { AppError, ErrorCodes } from '../utils/errors.js';

export async function apiKeyAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.header('authorization') ?? '';
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) throw new AppError(ErrorCodes.UNAUTHORIZED, 'Missing Bearer token.', 401);

    const apiKey = match[1].trim();
    if (!apiKey) throw new AppError(ErrorCodes.UNAUTHORIZED, 'Missing Bearer token.', 401);

    const client = await ClientModel.findOne({ apiKeyHash: hashApiKey(apiKey), status: 'active' });
    if (!client || !verifyApiKey(apiKey, client.apiKeyHash)) {
      throw new AppError(ErrorCodes.UNAUTHORIZED, 'Invalid API key.', 401);
    }

    req.client = { id: client._id, publicId: client.publicId, name: client.name };
    next();
  } catch (error) {
    next(error);
  }
}
