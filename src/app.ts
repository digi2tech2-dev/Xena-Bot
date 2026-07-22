import express from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { openApiSpec } from './config/swagger.js';
import { ConnectionController } from './controllers/connection.controller.js';
import { RechargeController } from './controllers/recharge.controller.js';
import { corsAllowlist } from './middleware/cors.js';
import { errorHandler } from './middleware/error-handler.js';
import { rateLimit } from './middleware/rate-limit.js';
import { requestIdMiddleware } from './middleware/request-id.js';
import { ConnectionService } from './services/connection.service.js';
import { RechargeService } from './services/recharge.service.js';
import { XenaProvider } from './providers/xena.types.js';
import { createXenaProvider } from './providers/xena.provider.js';
import { connectionRoutes } from './routes/connection.routes.js';
import { rechargeRoutes } from './routes/recharge.routes.js';
import { isDatabaseReady } from './config/database.js';
import { AppError, ErrorCodes } from './utils/errors.js';

export function createApp(provider: XenaProvider = createXenaProvider()): express.Express {
  const app = express();
  const connectionController = new ConnectionController(new ConnectionService(provider));
  const rechargeController = new RechargeController(new RechargeService(provider));

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(corsAllowlist);
  app.use(express.json({ limit: env.REQUEST_BODY_LIMIT }));
  app.use(requestIdMiddleware);

  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      logger.info({
        requestId: req.requestId,
        method: req.method,
        route: req.originalUrl,
        statusCode: res.statusCode,
        durationMs: Date.now() - started,
        clientPublicId: req.client?.publicId ?? null,
        connectionPublicId: (res.locals.connectionPublicId as string | undefined) ?? null,
        rechargePublicId: (res.locals.rechargePublicId as string | undefined) ?? null
      });
    });
    next();
  });

  app.get('/health/live', (_req, res) => {
    res.json({ data: { ok: true } });
  });

  app.get('/health/ready', (_req, res) => {
    const mongo = isDatabaseReady();
    res.status(mongo ? 200 : 503).json({ data: { mongo } });
  });

  if (env.DOCS_ENABLED) {
    app.get('/openapi.json', (_req, res) => {
      res.json(openApiSpec);
    });

    app.use(
      '/docs',
      swaggerUi.serve,
      swaggerUi.setup(openApiSpec, {
        swaggerOptions: {
          deepLinking: true,
          filter: true,
          displayRequestDuration: true,
          docExpansion: 'list',
          defaultModelsExpandDepth: 1,
          defaultModelExpandDepth: 2,
          persistAuthorization: false,
          tryItOutEnabled: env.DOCS_TRY_IT_OUT_ENABLED
        },
        customSiteTitle: 'Xena Recharge Adapter API'
      })
    );
  }
  app.use('/v1', rateLimit({ windowMs: env.RATE_LIMIT_WINDOW_MS, max: env.RATE_LIMIT_MAX, keyPrefix: 'general' }));
  app.use('/v1/connections', connectionRoutes(connectionController));
  app.use('/v1/recharges', rechargeRoutes(rechargeController));

  app.use((_req, _res, next) => {
    next(new AppError(ErrorCodes.NOT_FOUND, 'Route not found.', 404));
  });
  app.use(errorHandler);

  return app;
}
