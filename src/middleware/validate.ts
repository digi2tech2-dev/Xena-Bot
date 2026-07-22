import { NextFunction, Request, Response } from 'express';
import { ZodTypeAny } from 'zod';

export function validate(input: { body?: ZodTypeAny; params?: ZodTypeAny; headers?: ZodTypeAny }) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (input.body) req.body = input.body.parse(req.body);
    if (input.params) req.params = input.params.parse(req.params);
    if (input.headers) req.headers = input.headers.parse(req.headers);
    next();
  };
}
