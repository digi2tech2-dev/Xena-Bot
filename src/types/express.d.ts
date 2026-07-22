import { Types } from 'mongoose';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      client?: {
        id: Types.ObjectId;
        publicId: string;
        name: string;
      };
    }
  }
}

export {};
