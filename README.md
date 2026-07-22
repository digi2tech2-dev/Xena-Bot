# Xena Recharge Adapter MVP

Small backend-only API adapter for authorized Xena agency account owners.

Client backends authenticate to this service with an API key. The service logs in to the client-owned Xena agency account using Xena's normal username, password, and verification-code flow, stores the Xena token encrypted, and sends recharge requests to Xena. Clients never receive Xena tokens and never call Xena directly.

This is a server-to-server API. Never embed a client API key in browser JavaScript, mobile applications, HTML, public bundles, public repositories, or URLs. External websites should call this adapter from their own backend server.

This is an MVP integration adapter, not a payment gateway and not a production SaaS platform.

## Architecture

```text
Client Backend
  -> Express API
  -> MongoDB
  -> Xena Agency API
```

There are no queues, workers, Redis, webhooks, admin users, platform roles, or background retry systems.

## Setup

```bash
npm install
npm run typecheck
npm test
```

Start MongoDB locally:

```bash
mongod --dbpath ./data/db
```

Configure environment variables from `.env.example`. For local mock mode, defaults are enough.

```bash
npm run dev
```

Swagger UI is available at:

```text
http://localhost:5000/docs
```

Set `DOCS_ENABLED=false` to return 404 for `/docs` and `/openapi.json`. `DOCS_TRY_IT_OUT_ENABLED=false` is the production default.

## Create A Client

```bash
npm run create-client -- --name "Client Name"
```

The script stores only the API key hash and prints the full API key once.

## Connect A Xena Account

Start challenge:

```bash
curl -X POST http://localhost:5000/v1/connections/challenge \
  -H "Authorization: Bearer xra_live_example_key" \
  -H "Content-Type: application/json" \
  -d '{"displayName":"Main agency account","username":"agency@example.com","password":"password"}'
```

Verify:

```bash
curl -X POST http://localhost:5000/v1/connections/verify \
  -H "Authorization: Bearer xra_live_example_key" \
  -H "Content-Type: application/json" \
  -d '{"connectionId":"con_...","code":"1234"}'
```

Mock mode accepts verification code `1234`.

## Verify A Target User

```bash
curl -X GET http://localhost:5000/v1/connections/con_.../users/1234567 \
  -H "Authorization: Bearer xra_live_example_key"
```

The response contains only sanitized target profile fields: `uid`, `nickname`, `avatar`, `country`, and `valid`. Tokens, cookies, and raw upstream data are never returned.

## Get Current Balance

```bash
curl \
  -H "Authorization: Bearer <client-api-key>" \
  http://localhost:8000/v1/connections/<connection-id>/balance
```

The response contains only `balance`. It is fetched live from Xena and is not stored locally.

## Send A Recharge

```bash
curl -X POST http://localhost:5000/v1/recharges \
  -H "Authorization: Bearer xra_live_example_key" \
  -H "Idempotency-Key: order_123" \
  -H "Content-Type: application/json" \
  -d '{"connectionId":"con_...","targetUid":"1234567","amount":1000,"clientReference":"order_123"}'
```

Same `Idempotency-Key` and same payload returns the existing recharge. Same key with a different payload returns `409`.

Before calling Xena recharge, the adapter verifies the target UID through Xena's profile endpoint. If the target user is not found, the recharge is stored as failed and the upstream recharge call is not made.

## Unknown Outcomes

The API never automatically retries a recharge. If the provider times out after a request may have been sent, the recharge is stored as `unknown`. Operators must reconcile unknown outcomes manually outside this MVP.

## Mock Mode

Default:

```env
XENA_PROVIDER_MODE=mock
XENA_LIVE_ENABLED=false
```

Mock targets:

- `0000000` -> target user not found.
- `7777777` -> failed insufficient balance.
- `9999999` -> unknown recharge outcome.
- `9999998` -> profile verification upstream error.
- anything else -> succeeded.

## Live Mode

Live mode is disabled by default:

```env
XENA_PROVIDER_MODE=live
XENA_LIVE_ENABLED=true
```

Only enable live mode for an authorized agency account. Do not use credentials or tokens from supplied captures. Do not run automated real recharge tests.

## Production Deployment

Use `.env.production.example` as a template and store the real `.env.production` outside Git. Production startup requires real `API_KEY_PEPPER`, `MASTER_ENCRYPTION_KEY`, and HTTPS `PUBLIC_BASE_URL`.

```bash
npm run typecheck
npm run lint
npm test -- --runInBand
npm run docs:validate
npm run build
docker build -t xena-recharge-adapter:latest .
```

Deployment docs:

- `docs/DEPLOYMENT.md`
- `docs/PRODUCTION_CHECKLIST.md`
- `docs/INTEGRATION_GUIDE.md`
- `docs/postman/Xena-Recharge-API.postman_collection.json`

Rotate every secret exposed during development or screenshots before deployment.

## Security Notes

- API keys are stored hashed with `API_KEY_PEPPER`.
- Xena username, temporary password, challenge UUID, and Xena token are encrypted with AES-256-GCM.
- Xena tokens are never returned to clients.
- Passwords, verification codes, tokens, cookies, and API keys are redacted from logs.
- Client ownership is derived only from the Bearer API key.

## Known Upstream Uncertainties

- Xena token lifetime and renewal behavior.
- Whether Xena requires bearer token, `Admin-Token` cookie, or both for every endpoint.
- Exact recharge response contract and durable upstream transaction ID.
- Timeout-after-submit behavior.
- Upstream permission and commercial authorization terms.

Do not claim production readiness until these are verified with an official upstream agreement or documented API contract.
