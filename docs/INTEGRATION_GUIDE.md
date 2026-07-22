# Xena Recharge Adapter Integration Guide

This API is a server-to-server adapter for authorized Xena agency account owners. Your backend calls this adapter with your client API key. Browser frontends, mobile apps, public bundles, and public repositories must never contain the client API key.

## Base URL

Use the operator-provided base URL:

```bash
API_BASE_URL=https://api.example.com
CLIENT_API_KEY=<client-api-key>
CONNECTION_ID=<connection-id>
```

Local development commonly uses:

```bash
API_BASE_URL=http://localhost:8000
```

## Authentication

Every `/v1` endpoint requires:

```http
Authorization: Bearer <client-api-key>
```

This is your adapter client API key, not a Xena token. Never put API keys in URLs.

## Five-Minute Quick Start

1. Get a client API key privately from the adapter operator.
2. Start a connection challenge.
3. Submit the emailed verification code.
4. Verify the target user.
5. Retrieve the current balance.
6. Create a recharge with an `Idempotency-Key`.
7. Store the returned `rechargeId`.

## Connection Flow

Start challenge:

```bash
curl -X POST "$API_BASE_URL/v1/connections/challenge" \
  -H "Authorization: Bearer $CLIENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"displayName":"Main Agency","username":"agency@example.com","password":"<agency-password>"}'
```

Save `data.connectionId`. Credentials are encrypted and never returned.

Verify the emailed code:

```bash
curl -X POST "$API_BASE_URL/v1/connections/verify" \
  -H "Authorization: Bearer $CLIENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"connectionId":"<connection-id>","code":"1234"}'
```

Check connection status:

```bash
curl -H "Authorization: Bearer $CLIENT_API_KEY" \
  "$API_BASE_URL/v1/connections/$CONNECTION_ID"
```

## Target UID Verification

```bash
curl -H "Authorization: Bearer $CLIENT_API_KEY" \
  "$API_BASE_URL/v1/connections/$CONNECTION_ID/users/<target-uid>"
```

The response contains only `uid`, `nickname`, `avatar`, `country`, and `valid`.

## Balance Retrieval

```bash
curl -H "Authorization: Bearer $CLIENT_API_KEY" \
  "$API_BASE_URL/v1/connections/$CONNECTION_ID/balance"
```

The balance is fetched live from Xena and is not stored locally.

## Recharge Request

```bash
curl -X POST "$API_BASE_URL/v1/recharges" \
  -H "Authorization: Bearer $CLIENT_API_KEY" \
  -H "Idempotency-Key: order-2026-00001" \
  -H "Content-Type: application/json" \
  -d '{"connectionId":"<connection-id>","targetUid":"<target-uid>","amount":1000,"clientReference":"order-2026-00001"}'
```

JavaScript fetch:

```js
const response = await fetch(`${process.env.API_BASE_URL}/v1/recharges`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${process.env.CLIENT_API_KEY}`,
    'Idempotency-Key': 'order-2026-00001',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    connectionId: process.env.CONNECTION_ID,
    targetUid: process.env.TARGET_UID,
    amount: 1000,
    clientReference: 'order-2026-00001'
  })
});
```

PHP cURL:

```php
$ch = curl_init(getenv('API_BASE_URL') . '/v1/recharges');
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [
        'Authorization: Bearer ' . getenv('CLIENT_API_KEY'),
        'Idempotency-Key: order-2026-00001',
        'Content-Type: application/json'
    ],
    CURLOPT_POSTFIELDS => json_encode([
        'connectionId' => getenv('CONNECTION_ID'),
        'targetUid' => getenv('TARGET_UID'),
        'amount' => 1000,
        'clientReference' => 'order-2026-00001'
    ])
]);
$body = curl_exec($ch);
curl_close($ch);
```

## Recharge Status

```bash
curl -H "Authorization: Bearer $CLIENT_API_KEY" \
  "$API_BASE_URL/v1/recharges/<recharge-id>"
```

Statuses:

- `processing`: operation was created and is being handled in the request.
- `succeeded`: final successful result.
- `failed`: final failed result.
- `unknown`: upstream outcome is uncertain. Do not create a new idempotency key only because a client timed out.

## Idempotency

Every new recharge requires `Idempotency-Key`.

Correct retry:

```http
Idempotency-Key: order-1001
```

Use the same request body on every retry for the same business order.

Incorrect retry:

```http
First attempt:  Idempotency-Key: order-1001
Second attempt: Idempotency-Key: order-1002
```

The second key represents a new recharge and may charge again.

## Error Handling

Errors use:

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Safe message.",
    "requestId": "req_example"
  }
}
```

Use `error.code` for program logic. Do not rely on message text.

## Timeouts And Retries

Network timeouts do not prove that Xena did not process a request. Retry a recharge only with the same `Idempotency-Key` and identical body.

## Security Recommendations

- Store the client API key only on your backend.
- Do not put API keys in browser code, mobile apps, URLs, logs, or public repositories.
- Store `connectionId`, `rechargeId`, `Idempotency-Key`, and `clientReference`.
- Rotate API keys immediately if exposed.

## Go-Live Checklist

- Confirm HTTPS.
- Confirm production API key is newly generated.
- Confirm target UID verification works.
- Confirm balance retrieval works.
- Confirm idempotent retry behavior in your backend.
- Perform any live recharge only with explicit operator approval.

## Support

Contact: `<support-contact>`
