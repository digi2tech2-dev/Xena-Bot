import { Types } from 'mongoose';
import { RechargeModel } from '../models/recharge.model.js';
import { XenaConnectionModel } from '../models/xena-connection.model.js';
import { AppError, ErrorCodes } from '../utils/errors.js';
import { decryptSecret } from '../utils/encryption.js';
import { hashIdempotencyPayload } from '../utils/idempotency.js';
import { XenaProvider } from '../providers/xena.types.js';

type RechargePublic = {
  id: string;
  connectionId: string;
  targetUid: string;
  amount: number;
  clientReference: string | null;
  status: 'processing' | 'succeeded' | 'failed' | 'unknown';
  providerMessage: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
};

const idempotencyFlight = new Map<string, { hash: string; promise: Promise<RechargePublic> }>();

function classifyUnknown(error: unknown): { status: 'unknown' | 'failed'; message: string; code?: string } {
  if (error && typeof error === 'object' && 'response' in error) {
    return { status: 'failed', message: 'The provider rejected the recharge.', code: 'UPSTREAM_REJECTED' };
  }
  return { status: 'unknown', message: 'The upstream outcome is uncertain.' };
}

export class RechargeService {
  constructor(private readonly provider: XenaProvider) {}

  async create(clientId: Types.ObjectId, input: {
    connectionId: string;
    targetUid: string;
    amount: number;
    clientReference?: string;
    idempotencyKey: string;
  }) {
    const idempotencyKey = input.idempotencyKey.trim();
    if (!idempotencyKey) throw new AppError(ErrorCodes.VALIDATION_FAILED, 'Idempotency-Key is required.', 400);

    const payloadHash = hashIdempotencyPayload({
      connectionId: input.connectionId,
      targetUid: input.targetUid,
      amount: input.amount,
      clientReference: input.clientReference ?? null
    });

    const existing = await RechargeModel.findOne({ clientId, idempotencyKey });
    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        throw new AppError(ErrorCodes.CONFLICT, 'Idempotency-Key already used with a different payload.', 409);
      }
      return this.toPublic(existing);
    }

    const flightKey = `${clientId.toString()}:${idempotencyKey}`;
    const inFlight = idempotencyFlight.get(flightKey);
    if (inFlight) {
      if (inFlight.hash !== payloadHash) {
        throw new AppError(ErrorCodes.CONFLICT, 'Idempotency-Key already used with a different payload.', 409);
      }
      return inFlight.promise;
    }

    const promise = this.runCreate(clientId, {
      ...input,
      idempotencyKey,
      payloadHash
    }).finally(() => {
      idempotencyFlight.delete(flightKey);
    });

    idempotencyFlight.set(flightKey, { hash: payloadHash, promise });
    return promise;
  }

  private async runCreate(clientId: Types.ObjectId, input: {
    connectionId: string;
    targetUid: string;
    amount: number;
    clientReference?: string;
    idempotencyKey: string;
    payloadHash: string;
  }) {
    const connection = await XenaConnectionModel.findOne({
      publicId: input.connectionId,
      clientId,
      status: 'connected'
    });

    if (!connection || !connection.tokenEncrypted) {
      throw new AppError(ErrorCodes.NOT_FOUND, 'Connected connection not found.', 404);
    }

    const recharge = await RechargeModel.create({
      clientId,
      connectionId: connection._id,
      idempotencyKey: input.idempotencyKey,
      payloadHash: input.payloadHash,
      clientReference: input.clientReference,
      targetUid: input.targetUid,
      amount: input.amount,
      status: 'processing'
    });

    try {
      const token = decryptSecret(connection.tokenEncrypted);
      const profile = await this.provider.getTargetProfile({
        token,
        uid: input.targetUid
      });

      if (!profile.ok) {
        if (profile.reauthenticationRequired) {
          connection.status = 'reauthentication_required';
          connection.lastErrorCode = profile.errorCode;
          connection.lastErrorMessage = profile.errorMessage;
          await connection.save();
        }
        recharge.status = 'failed';
        recharge.errorCode = profile.errorCode ?? ErrorCodes.XENA_PROFILE_UPSTREAM_ERROR;
        recharge.errorMessage = profile.errorMessage ?? 'Xena could not verify the target user.';
        await recharge.save();
        return this.toPublic(recharge);
      }

      const result = await this.provider.recharge({
        token,
        uid: input.targetUid,
        amount: input.amount,
        clientReference: input.clientReference
      });

      recharge.status = result.status;
      recharge.providerMessage = result.providerMessage;
      recharge.providerResponseSanitized = result.providerResponseSanitized;
      recharge.errorCode = result.errorCode;
      recharge.errorMessage = result.errorMessage;
      await recharge.save();
      return this.toPublic(recharge);
    } catch (error) {
      const classified = classifyUnknown(error);
      recharge.status = classified.status;
      recharge.errorCode = classified.code ?? 'UNKNOWN';
      recharge.errorMessage = classified.message;
      await recharge.save();
      return this.toPublic(recharge);
    }
  }

  async get(clientId: Types.ObjectId, rechargeId: string) {
    const recharge = await RechargeModel.findOne({ publicId: rechargeId, clientId });
    if (!recharge) throw new AppError(ErrorCodes.NOT_FOUND, 'Recharge not found.', 404);
    return this.toPublic(recharge);
  }

  private async toPublic(recharge: {
    publicId: string;
    connectionId: Types.ObjectId;
    targetUid: string;
    amount: number;
    clientReference?: string | null;
    status: 'processing' | 'succeeded' | 'failed' | 'unknown';
    providerMessage?: string | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    createdAt: Date;
    updatedAt: Date;
  }): Promise<RechargePublic> {
    const connection = await XenaConnectionModel.findById(recharge.connectionId).select('publicId').lean();
    return {
      id: recharge.publicId,
      connectionId: connection?.publicId ?? recharge.connectionId.toString(),
      targetUid: recharge.targetUid,
      amount: recharge.amount,
      clientReference: recharge.clientReference ?? null,
      status: recharge.status,
      providerMessage: recharge.providerMessage ?? null,
      errorCode: recharge.errorCode ?? null,
      errorMessage: recharge.errorMessage ?? null,
      createdAt: recharge.createdAt,
      updatedAt: recharge.updatedAt
    };
  }
}
