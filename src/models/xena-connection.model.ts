import { InferSchemaType, Schema, model, Types } from 'mongoose';
import { publicId } from '../utils/public-id.js';

const pendingChallengeSchema = new Schema(
  {
    uuidEncrypted: { type: String, required: true },
    passwordEncrypted: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    attempts: { type: Number, required: true, default: 0 }
  },
  { _id: false }
);

const xenaConnectionSchema = new Schema(
  {
    publicId: { type: String, required: true, unique: true, default: () => publicId('con') },
    clientId: { type: Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
    displayName: { type: String, required: true, maxlength: 100 },
    usernameEncrypted: { type: String, required: true },
    tokenEncrypted: { type: String },
    tokenExpiresAt: { type: Date },
    status: {
      type: String,
      required: true,
      enum: ['pending', 'verification_required', 'connected', 'reauthentication_required', 'disabled'],
      default: 'pending'
    },
    pendingChallenge: { type: pendingChallengeSchema },
    lastErrorCode: { type: String },
    lastErrorMessage: { type: String }
  },
  { timestamps: true }
);

export type XenaConnection = InferSchemaType<typeof xenaConnectionSchema> & {
  clientId: Types.ObjectId;
};

export const XenaConnectionModel = model('XenaConnection', xenaConnectionSchema);
