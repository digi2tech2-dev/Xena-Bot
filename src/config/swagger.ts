import { env } from './env.js';

const errorExample = (code: string, message: string) => ({
  error: {
    code,
    message,
    requestId: 'req_example'
  }
});

const standardErrors = {
  '400': { description: 'Validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
  '401': { description: 'Missing or invalid client API key', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
  '404': { description: 'Resource not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
  '409': { description: 'Conflict or connection state error', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
  '429': { description: 'Rate limit exceeded', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
  '502': { description: 'Safe upstream error', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } }
};

function servers(publicBaseUrl = env.PUBLIC_BASE_URL): Array<{ url: string; description: string }> {
  const configured = publicBaseUrl ? [{ url: publicBaseUrl, description: 'Configured API base URL' }] : [];
  return [
    ...configured,
    { url: `http://localhost:${env.PORT}`, description: 'Local development' },
    { url: 'https://api.example.com', description: 'Production placeholder' }
  ];
}

export function createOpenApiSpec(publicBaseUrl = env.PUBLIC_BASE_URL) {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Xena Recharge Adapter API',
      version: '0.1.0',
      description: [
        'Server-to-server MVP API for authorized Xena agency account owners.',
        '',
        'Important: Client API keys must be stored only on the API consumer backend. Never embed a client API key in browser JavaScript, mobile applications, HTML source, public repositories, or URLs.',
        '',
        'Authentication uses `Authorization: Bearer <client-api-key>`. This is not a Xena token. Xena credentials are submitted only during the connection flow and Xena tokens are encrypted by this adapter and never returned.',
        '',
        'Quick start: obtain a client API key, request a connection challenge, verify the emailed code, check connection status, verify a target user, retrieve balance, create a recharge with an Idempotency-Key, then retrieve the recharge result.',
        '',
        'If Swagger Try It Out is enabled by the operator, use only a dedicated test API key and an authorized account.',
        '',
        'Amounts are positive safe integers as accepted by the current adapter. API consumers should treat IDs as opaque strings and use `error.code` rather than message text.',
        '',
        'Idempotency warning: retry the same business order with the same Idempotency-Key and same body. A new key represents a new recharge and may charge again.',
        '',
        'Support: contact <support-contact>. Integration guide: docs/INTEGRATION_GUIDE.md.'
      ].join('\n')
    },
    servers: servers(publicBaseUrl),
    tags: [
      { name: 'Health', description: 'Process and readiness checks.' },
      { name: 'Connections', description: 'Xena account connection setup and status.' },
      { name: 'Target Users', description: 'Read-only target user verification.' },
      { name: 'Balance', description: 'Read-only current balance retrieval.' },
      { name: 'Recharges', description: 'Synchronous recharge creation and status.' }
    ],
    components: {
      securitySchemes: {
        ClientApiKey: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'Client API Key',
          description:
            'Use `Authorization: Bearer <client-api-key>`. Store this key only on your backend. Never send it in URLs or public client applications.'
        }
      },
      parameters: {
        ConnectionId: {
          in: 'path',
          name: 'connectionId',
          required: true,
          schema: { type: 'string', pattern: '^con_' },
          example: 'con_example'
        },
        TargetUid: {
          in: 'path',
          name: 'targetUid',
          required: true,
          schema: { type: 'string', maxLength: 50, pattern: '^\\d+$' },
          example: '<target-uid>'
        },
        RechargeId: {
          in: 'path',
          name: 'rechargeId',
          required: true,
          schema: { type: 'string', pattern: '^rch_' },
          example: 'rch_example'
        },
        IdempotencyKey: {
          in: 'header',
          name: 'Idempotency-Key',
          required: true,
          schema: { $ref: '#/components/schemas/IdempotencyKey' },
          example: 'order-2026-00001'
        }
      },
      schemas: {
        RequestId: { type: 'string', example: 'req_example' },
        ErrorResponse: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message', 'requestId'],
              properties: {
                code: {
                  type: 'string',
                  enum: [
                    'VALIDATION_FAILED',
                    'UNAUTHORIZED',
                    'FORBIDDEN',
                    'NOT_FOUND',
                    'CONFLICT',
                    'RATE_LIMIT_EXCEEDED',
                    'CONNECTION_NOT_CONNECTED',
                    'TARGET_USER_NOT_FOUND',
                    'XENA_REAUTHENTICATION_REQUIRED',
                    'XENA_PROFILE_UPSTREAM_ERROR',
                    'XENA_PROFILE_CONTRACT_CHANGED',
                    'XENA_BALANCE_UPSTREAM_ERROR',
                    'XENA_BALANCE_CONTRACT_CHANGED',
                    'XENA_LOGIN_REJECTED',
                    'XENA_UPSTREAM_TIMEOUT',
                    'INTERNAL'
                  ]
                },
                message: { type: 'string', example: 'Safe message.' },
                requestId: { $ref: '#/components/schemas/RequestId' }
              }
            }
          },
          example: errorExample('UNAUTHORIZED', 'Invalid API key.')
        },
        ValidationErrorResponse: {
          allOf: [{ $ref: '#/components/schemas/ErrorResponse' }],
          example: errorExample('VALIDATION_FAILED', 'Invalid request.')
        },
        ConnectionStatus: {
          type: 'string',
          enum: ['pending', 'verification_required', 'connected', 'reauthentication_required', 'disabled']
        },
        RechargeStatus: {
          type: 'string',
          enum: ['processing', 'succeeded', 'failed', 'unknown'],
          description:
            '`processing` means the operation has been created and is being handled in this request. `succeeded` and `failed` are final. `unknown` means the upstream outcome is uncertain; do not create a new Idempotency-Key merely because a client timed out.'
        },
        IdempotencyKey: {
          type: 'string',
          minLength: 1,
          maxLength: 150,
          description: 'Consumer-generated key for one business recharge operation.'
        },
        ChallengeRequest: {
          type: 'object',
          required: ['displayName', 'username', 'password'],
          properties: {
            connectionId: { type: 'string', description: 'Optional existing connection ID for reconnect.', example: 'con_example' },
            displayName: { type: 'string', maxLength: 100, example: 'Main Agency' },
            username: { type: 'string', maxLength: 200, example: 'agency@example.com' },
            password: { type: 'string', maxLength: 300, example: '<agency-password>' }
          }
        },
        ChallengeResponse: {
          type: 'object',
          required: ['data', 'requestId'],
          properties: {
            data: {
              type: 'object',
              required: ['connectionId', 'status', 'expiresAt'],
              properties: {
                connectionId: { type: 'string', example: 'con_example' },
                status: { type: 'string', enum: ['verification_required'] },
                expiresAt: { type: 'string', format: 'date-time' }
              }
            },
            requestId: { $ref: '#/components/schemas/RequestId' }
          }
        },
        VerifyRequest: {
          type: 'object',
          required: ['connectionId', 'code'],
          properties: {
            connectionId: { type: 'string', example: 'con_example' },
            code: { type: 'string', maxLength: 20, example: '1234' }
          }
        },
        Connection: {
          type: 'object',
          required: ['connectionId', 'displayName', 'username', 'status', 'tokenExpiresAt', 'lastErrorCode', 'lastErrorMessage', 'createdAt', 'updatedAt'],
          properties: {
            connectionId: { type: 'string', example: 'con_example' },
            displayName: { type: 'string', example: 'Main Agency' },
            username: { type: 'string', example: 'ag***@example.com' },
            status: { $ref: '#/components/schemas/ConnectionStatus' },
            tokenExpiresAt: { type: 'string', format: 'date-time', nullable: true },
            lastErrorCode: { type: 'string', nullable: true },
            lastErrorMessage: { type: 'string', nullable: true },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' }
          }
        },
        TargetUser: {
          type: 'object',
          required: ['uid', 'nickname', 'avatar', 'country', 'valid'],
          properties: {
            uid: { type: 'string', example: '<target-uid>' },
            nickname: { type: 'string', nullable: true, example: 'Safe nickname' },
            avatar: { type: 'string', nullable: true, example: null },
            country: { type: 'string', nullable: true, example: 'EG' },
            valid: { type: 'boolean', example: true }
          }
        },
        BalanceResponse: {
          type: 'object',
          required: ['balance'],
          properties: {
            balance: { type: 'integer', minimum: 0, example: 19439706 }
          }
        },
        RechargeRequest: {
          type: 'object',
          required: ['connectionId', 'targetUid', 'amount'],
          properties: {
            connectionId: { type: 'string', example: 'con_example' },
            targetUid: { type: 'string', maxLength: 50, pattern: '^\\d+$', example: '<target-uid>' },
            amount: { type: 'integer', minimum: 1, example: 1000 },
            clientReference: { type: 'string', maxLength: 100, example: 'order-2026-00001' }
          }
        },
        Recharge: {
          type: 'object',
          required: ['id', 'connectionId', 'targetUid', 'amount', 'clientReference', 'status', 'providerMessage', 'errorCode', 'errorMessage', 'createdAt', 'updatedAt'],
          properties: {
            id: { type: 'string', example: 'rch_example' },
            connectionId: { type: 'string', example: 'con_example' },
            targetUid: { type: 'string', example: '<target-uid>' },
            amount: { type: 'integer', example: 1000 },
            clientReference: { type: 'string', nullable: true, example: 'order-2026-00001' },
            status: { $ref: '#/components/schemas/RechargeStatus' },
            providerMessage: { type: 'string', nullable: true },
            errorCode: { type: 'string', nullable: true },
            errorMessage: { type: 'string', nullable: true },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' }
          }
        }
      }
    },
    paths: {
      '/health/live': {
        get: {
          tags: ['Health'],
          operationId: 'getLiveHealth',
          summary: 'Live health check',
          description: 'Returns whether the process is running. This route does not require a client API key.',
          responses: { '200': { description: 'Process is live', content: { 'application/json': { example: { data: { ok: true } } } } } }
        }
      },
      '/health/ready': {
        get: {
          tags: ['Health'],
          operationId: 'getReadyHealth',
          summary: 'Readiness health check',
          description: 'Returns whether the API can serve requests and MongoDB is connected. No secrets or connection strings are exposed.',
          responses: { '200': { description: 'Ready', content: { 'application/json': { example: { data: { mongo: true } } } } }, '503': { description: 'Not ready' } }
        }
      },
      '/docs': {
        get: {
          tags: ['Health'],
          operationId: 'getSwaggerUi',
          summary: 'Open Swagger UI',
          description: 'Serves the interactive API documentation when DOCS_ENABLED=true. Try It Out is controlled by DOCS_TRY_IT_OUT_ENABLED.',
          responses: { '200': { description: 'Swagger UI HTML' }, '404': { description: 'Documentation disabled' } }
        }
      },
      '/openapi.json': {
        get: {
          tags: ['Health'],
          operationId: 'getOpenApiDocument',
          summary: 'Get OpenAPI document',
          description: 'Returns the OpenAPI JSON document when DOCS_ENABLED=true.',
          responses: { '200': { description: 'OpenAPI JSON' }, '404': { description: 'Documentation disabled' } }
        }
      },
      '/v1/connections/challenge': {
        post: {
          tags: ['Connections'],
          operationId: 'startConnectionChallenge',
          security: [{ ClientApiKey: [] }],
          summary: 'Start a Xena connection challenge',
          description: 'Starts Xena email verification for an authorized agency account. Credentials are encrypted and never returned.',
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ChallengeRequest' } } } },
          responses: { '200': { description: 'Challenge started', content: { 'application/json': { schema: { $ref: '#/components/schemas/ChallengeResponse' } } } }, ...standardErrors }
        }
      },
      '/v1/connections/verify': {
        post: {
          tags: ['Connections'],
          operationId: 'verifyConnectionLogin',
          security: [{ ClientApiKey: [] }],
          summary: 'Verify emailed Xena code',
          description: 'Submits the emailed verification code. A successful Xena token is encrypted and never returned.',
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/VerifyRequest' } } } },
          responses: { '200': { description: 'Connection verified', content: { 'application/json': { example: { data: { connectionId: 'con_example', status: 'connected' }, requestId: 'req_example' } } } }, ...standardErrors }
        }
      },
      '/v1/connections/{connectionId}': {
        get: {
          tags: ['Connections'],
          operationId: 'getConnection',
          security: [{ ClientApiKey: [] }],
          summary: 'Get connection status',
          description: 'Returns a connection belonging to the authenticated client without encrypted values or upstream tokens.',
          parameters: [{ $ref: '#/components/parameters/ConnectionId' }],
          responses: { '200': { description: 'Connection', content: { 'application/json': { schema: { $ref: '#/components/schemas/Connection' } } } }, ...standardErrors }
        }
      },
      '/v1/connections/{connectionId}/users/{targetUid}': {
        get: {
          tags: ['Target Users'],
          operationId: 'getTargetUser',
          security: [{ ClientApiKey: [] }],
          summary: 'Verify target user',
          description: 'Looks up a target user through the connected Xena agency account and returns only sanitized fields.',
          parameters: [{ $ref: '#/components/parameters/ConnectionId' }, { $ref: '#/components/parameters/TargetUid' }],
          responses: { '200': { description: 'Sanitized target user', content: { 'application/json': { schema: { $ref: '#/components/schemas/TargetUser' } } } }, ...standardErrors }
        }
      },
      '/v1/connections/{connectionId}/balance': {
        get: {
          tags: ['Balance'],
          operationId: 'getConnectionBalance',
          security: [{ ClientApiKey: [] }],
          summary: 'Get current balance',
          description: 'Fetches the current balance live from Xena. The balance is not cached or stored locally.',
          parameters: [{ $ref: '#/components/parameters/ConnectionId' }],
          responses: { '200': { description: 'Current balance', content: { 'application/json': { schema: { $ref: '#/components/schemas/BalanceResponse' }, example: { data: { balance: 19439706 }, requestId: 'req_example' } } } }, ...standardErrors }
        }
      },
      '/v1/recharges': {
        post: {
          tags: ['Recharges'],
          operationId: 'createRecharge',
          security: [{ ClientApiKey: [] }],
          summary: 'Create recharge',
          description:
            'Creates one synchronous recharge. Requires Idempotency-Key. Same key and same payload returns the existing operation; same key with different payload returns 409.',
          parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }],
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/RechargeRequest' } } } },
          responses: { '200': { description: 'Recharge result', content: { 'application/json': { schema: { $ref: '#/components/schemas/Recharge' } } } }, ...standardErrors }
        }
      },
      '/v1/recharges/{rechargeId}': {
        get: {
          tags: ['Recharges'],
          operationId: 'getRecharge',
          security: [{ ClientApiKey: [] }],
          summary: 'Get recharge result',
          description: 'Returns a recharge belonging to the authenticated client.',
          parameters: [{ $ref: '#/components/parameters/RechargeId' }],
          responses: { '200': { description: 'Recharge', content: { 'application/json': { schema: { $ref: '#/components/schemas/Recharge' } } } }, ...standardErrors }
        }
      }
    }
  } as const;
}

export const openApiSpec = createOpenApiSpec();
