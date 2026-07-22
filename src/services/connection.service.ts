import { Types } from 'mongoose';
import { XenaConnectionModel } from '../models/xena-connection.model.js';
import { AppError, ErrorCodes } from '../utils/errors.js';
import { decryptSecret, encryptSecret } from '../utils/encryption.js';
import { XenaChallengeResult, XenaProvider } from '../providers/xena.types.js';

const MAX_VERIFICATION_ATTEMPTS = 3;

function maskUsername(username: string): string {
  if (username.includes('@')) {
    const [local, domain] = username.split('@');
    return `${local.slice(0, 2)}***@${domain}`;
  }
  if (username.length <= 4) return '***';
  return `${username.slice(0, 2)}***${username.slice(-2)}`;
}

export class ConnectionService {
  constructor(private readonly provider: XenaProvider) {}

  async startChallenge(clientId: Types.ObjectId, input: {
    connectionId?: string;
    displayName: string;
    username: string;
    password: string;
  }) {
    let connection = input.connectionId
      ? await XenaConnectionModel.findOne({ publicId: input.connectionId, clientId })
      : null;

    if (input.connectionId && !connection) {
      throw new AppError(ErrorCodes.NOT_FOUND, 'Connection not found.', 404);
    }

    let challenge: XenaChallengeResult;
    try {
      challenge = await this.provider.createChallenge({
        username: input.username,
        password: input.password
      });
    } catch (error) {
      if (connection) {
        connection.pendingChallenge = undefined;
        connection.lastErrorCode = error instanceof AppError ? error.code : ErrorCodes.UNKNOWN;
        connection.lastErrorMessage = error instanceof AppError ? error.message : 'Xena challenge failed.';
        if (connection.status !== 'connected' && connection.status !== 'disabled') {
          connection.status = 'pending';
        }
        await connection.save();
      }
      throw error;
    }

    if (!connection) {
      connection = await XenaConnectionModel.create({
        clientId,
        displayName: input.displayName,
        usernameEncrypted: encryptSecret(input.username)
      });
    } else {
      connection.displayName = input.displayName;
      connection.usernameEncrypted = encryptSecret(input.username);
    }

    connection.status = 'verification_required';
    connection.pendingChallenge = {
      uuidEncrypted: encryptSecret(challenge.uuid),
      passwordEncrypted: encryptSecret(input.password),
      expiresAt: challenge.expiresAt,
      attempts: 0
    };
    connection.lastErrorCode = undefined;
    connection.lastErrorMessage = undefined;
    await connection.save();

    return {
      connectionId: connection.publicId,
      status: connection.status,
      expiresAt: challenge.expiresAt
    };
  }

  async verify(clientId: Types.ObjectId, input: { connectionId: string; code: string }) {
    const connection = await XenaConnectionModel.findOne({ publicId: input.connectionId, clientId });
    if (!connection) throw new AppError(ErrorCodes.NOT_FOUND, 'Connection not found.', 404);
    if (connection.status === 'disabled') throw new AppError(ErrorCodes.FORBIDDEN, 'Connection is disabled.', 403);
    if (!connection.pendingChallenge) {
      throw new AppError(ErrorCodes.CONFLICT, 'No pending challenge exists.', 409);
    }
    if (connection.pendingChallenge.expiresAt.getTime() <= Date.now()) {
      connection.pendingChallenge = undefined;
      connection.status = 'reauthentication_required';
      await connection.save();
      throw new AppError(ErrorCodes.CONFLICT, 'The challenge has expired.', 409);
    }

    const pending = connection.pendingChallenge;
    pending.attempts += 1;

    const username = decryptSecret(connection.usernameEncrypted);
    const password = decryptSecret(pending.passwordEncrypted);
    const uuid = decryptSecret(pending.uuidEncrypted);
    const result = await this.provider.verifyLogin({ username, password, uuid, code: input.code });

    if (!result.ok) {
      connection.lastErrorCode = result.errorCode ?? ErrorCodes.XENA_LOGIN_REJECTED;
      connection.lastErrorMessage = result.errorMessage ?? 'Verification failed.';
      if (pending.attempts >= MAX_VERIFICATION_ATTEMPTS) {
        connection.pendingChallenge = undefined;
        connection.status = 'reauthentication_required';
      } else {
        connection.status = 'verification_required';
        connection.pendingChallenge = pending;
      }
      await connection.save();
      throw new AppError(result.errorCode ?? ErrorCodes.XENA_LOGIN_REJECTED, result.errorMessage ?? 'Verification failed.', result.errorStatusCode ?? 409);
    }

    if (!result.token) {
      throw new AppError(ErrorCodes.UPSTREAM_ERROR, 'Login succeeded without a usable token.', 502);
    }

    connection.tokenEncrypted = encryptSecret(result.token);
    connection.tokenExpiresAt = result.tokenExpiresAt;
    connection.status = 'connected';
    connection.pendingChallenge = undefined;
    connection.lastErrorCode = undefined;
    connection.lastErrorMessage = undefined;
    await connection.save();

    return {
      connectionId: connection.publicId,
      status: connection.status
    };
  }

  async get(clientId: Types.ObjectId, connectionId: string) {
    const connection = await XenaConnectionModel.findOne({ publicId: connectionId, clientId });
    if (!connection) throw new AppError(ErrorCodes.NOT_FOUND, 'Connection not found.', 404);
    return {
      connectionId: connection.publicId,
      displayName: connection.displayName,
      username: maskUsername(decryptSecret(connection.usernameEncrypted)),
      status: connection.status,
      tokenExpiresAt: connection.tokenExpiresAt,
      lastErrorCode: connection.lastErrorCode ?? null,
      lastErrorMessage: connection.lastErrorMessage ?? null,
      createdAt: connection.createdAt,
      updatedAt: connection.updatedAt
    };
  }

  async getTargetProfile(clientId: Types.ObjectId, input: { connectionId: string; targetUid: string }) {
    const connection = await XenaConnectionModel.findOne({ publicId: input.connectionId, clientId });
    if (!connection) throw new AppError(ErrorCodes.NOT_FOUND, 'Connection not found.', 404);
    if (connection.status !== 'connected' || !connection.tokenEncrypted) {
      throw new AppError(ErrorCodes.CONNECTION_NOT_CONNECTED, 'The Xena connection is not connected.', 409);
    }

    const result = await this.provider.getTargetProfile({
      token: decryptSecret(connection.tokenEncrypted),
      uid: input.targetUid
    });

    if (!result.ok || !result.profile) {
      if (result.reauthenticationRequired) {
        connection.status = 'reauthentication_required';
        connection.lastErrorCode = result.errorCode;
        connection.lastErrorMessage = result.errorMessage;
        await connection.save();
      }
      throw new AppError(
        result.errorCode ?? ErrorCodes.XENA_PROFILE_UPSTREAM_ERROR,
        result.errorMessage ?? 'Xena could not verify the target user.',
        result.errorStatusCode ?? 502
      );
    }

    return result.profile;
  }

  async getBalance(clientId: Types.ObjectId, connectionId: string) {
    const connection = await XenaConnectionModel.findOne({ publicId: connectionId, clientId });
    if (!connection) throw new AppError(ErrorCodes.NOT_FOUND, 'Connection not found.', 404);
    if (connection.status !== 'connected' || !connection.tokenEncrypted) {
      throw new AppError(ErrorCodes.CONNECTION_NOT_CONNECTED, 'The Xena connection is not connected.', 409);
    }

    const result = await this.provider.getBalance({
      token: decryptSecret(connection.tokenEncrypted)
    });

    if (!result.ok || result.balance === undefined) {
      if (result.reauthenticationRequired) {
        connection.status = 'reauthentication_required';
        connection.lastErrorCode = result.errorCode;
        connection.lastErrorMessage = result.errorMessage;
        await connection.save();
      }
      throw new AppError(
        result.errorCode ?? ErrorCodes.XENA_BALANCE_UPSTREAM_ERROR,
        result.errorMessage ?? 'Xena could not retrieve the current balance.',
        result.errorStatusCode ?? 502
      );
    }

    return { balance: result.balance };
  }
}
