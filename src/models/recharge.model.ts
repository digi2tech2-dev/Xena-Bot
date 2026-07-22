import { InferSchemaType, Schema, model, Types } from 'mongoose';
import { publicId } from '../utils/public-id.js';

const rechargeSchema = new Schema(
  {
    publicId: { type: String, required: true, unique: true, default: () => publicId('rch') },
    clientId: { type: Schema.Types.ObjectId, ref: 'Client', required: true, index: true },
    connectionId: { type: Schema.Types.ObjectId, ref: 'XenaConnection', required: true, index: true },
    idempotencyKey: { type: String, required: true, maxlength: 150 },
    payloadHash: { type: String, required: true },
    clientReference: { type: String, maxlength: 100 },
    targetUid: { type: String, required: true, maxlength: 50 },
    amount: { type: Number, required: true },
    status: {
      type: String,
      required: true,
      enum: ['processing', 'succeeded', 'failed', 'unknown'],
      default: 'processing'
    },
    providerMessage: { type: String },
    providerResponseSanitized: { type: Schema.Types.Mixed },
    errorCode: { type: String },
    errorMessage: { type: String }
  },
  { timestamps: true }
);

rechargeSchema.index({ clientId: 1, idempotencyKey: 1 }, { unique: true });
rechargeSchema.index({ clientId: 1, createdAt: -1 });
rechargeSchema.index({ connectionId: 1, createdAt: -1 });
rechargeSchema.index({ clientId: 1, clientReference: 1 });

export type Recharge = InferSchemaType<typeof rechargeSchema> & {
  clientId: Types.ObjectId;
  connectionId: Types.ObjectId;
};

export const RechargeModel = model('Recharge', rechargeSchema);
