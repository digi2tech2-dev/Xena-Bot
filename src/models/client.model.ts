import { InferSchemaType, Schema, model } from 'mongoose';
import { publicId } from '../utils/public-id.js';

const clientSchema = new Schema(
  {
    publicId: { type: String, required: true, unique: true, default: () => publicId('cli') },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    apiKeyHash: { type: String, required: true, unique: true },
    apiKeyPrefix: { type: String, required: true },
    status: {
      type: String,
      required: true,
      enum: ['active', 'disabled'],
      default: 'active'
    }
  },
  { timestamps: true }
);

clientSchema.index({ status: 1 });

export type Client = InferSchemaType<typeof clientSchema>;
export const ClientModel = model('Client', clientSchema);
