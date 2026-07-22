# Changelog

## 0.1.0

- Prepared the Xena Recharge Adapter MVP for first production deployment.
- Added production environment templates, Docker packaging, deployment docs, API documentation, and Postman templates.
- Added read-only profile and balance documentation.
- Added in-process rate limiting, configurable request limits, documentation toggles, CORS allowlist configuration, and graceful shutdown.

Breaking changes require a new API version. The current API is `v1`. Non-breaking optional fields may be added, and consumers should ignore unknown response fields.
