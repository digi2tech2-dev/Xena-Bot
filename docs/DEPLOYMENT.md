# Deployment Guide

This guide describes a generic first production deployment for the Xena Recharge Adapter MVP. It does not include real domains, IP addresses, secrets, or database URIs.

## Process

1. Provision a Linux VPS or container host.
2. Configure DNS for `<your-domain>`.
3. Install Docker and Docker Compose.
4. Create `.env.production` outside source control from `.env.production.example`.
5. Configure an authenticated production MongoDB deployment.
6. Build or pull the API image.
7. Start `docker-compose.production.yml`.
8. Configure Nginx from `deploy/nginx/api.conf.template`.
9. Provision TLS certificates outside this repository.
10. Verify health endpoints.
11. Verify documentation access.
12. Create a new production client API key.
13. Perform read-only connection, profile, and balance tests.
14. Perform one authorized minimum-value recharge only after operator approval.
15. Enable monitoring and backups.

## Environment File

```bash
cp .env.production.example .env.production
editor .env.production
```

Generate new production-only values for:

- `API_KEY_PEPPER`
- `MASTER_ENCRYPTION_KEY`
- `MONGODB_URI`
- `PUBLIC_BASE_URL`

Never commit `.env.production`.

## Build And Start

```bash
docker build -t xena-recharge-adapter:<release-tag> .
docker compose -f docker-compose.production.yml up -d
```

## Verify

```bash
curl https://<your-domain>/health/live
curl https://<your-domain>/health/ready
curl https://<your-domain>/openapi.json
```

If documentation is disabled, `/docs` and `/openapi.json` should return 404.

## First Client API Key

Run the client creation script in a controlled environment that can reach MongoDB:

```bash
npm run create-client -- --name "<client-name>"
```

The full API key is printed once. Store it securely.

## One Process First

Run one Node.js process per container for the first release. Node handles concurrent asynchronous requests in one process. Scale to multiple replicas only after idempotency and concurrency behavior has been tested against the shared production MongoDB deployment.

Every replica must use the same:

- `API_KEY_PEPPER`
- `MASTER_ENCRYPTION_KEY`
- MongoDB database

No local filesystem state may be required for authentication or idempotency.

## Rollback

Keep previous image tags available:

```bash
docker tag xena-recharge-adapter:<previous-tag> xena-recharge-adapter:latest
docker compose -f docker-compose.production.yml up -d
```

Confirm health endpoints after rollback.
