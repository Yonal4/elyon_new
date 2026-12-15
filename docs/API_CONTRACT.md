# ELYON VOSS — Backend API & Data Contract

This document defines the production backend API and Firestore data architecture implemented for **ELYON VOSS**.

- **Architecture**: Hybrid Firebase Starter Tier + Node.js / Express (`server.ts`)
  - **Authentication, Catalogue, Cart, Orders, Inventory, Discounts, Settings, Media**: Firebase Auth, Cloud Firestore (`ai-studio-elyonvossbeta-ab3aa4a8-1983-445d-95ff-84e72b1ecb93`), and Firebase Storage, governed by `firestore.rules`.
  - **Token Verification, Provider-Independent Payments, Webhooks, Contact, Newsletter, Security Hardening**: Node.js + Express REST API (`/api/v1/*`) using Firebase Admin `verifyIdToken()` (IAM-free).
  - **Money Convention**: All monetary values are integer minor units (`{ amount: number, currency: "USD" }`). Never floats.

---

## 1. Error Format

All non-2xx Express responses return:

```json
{
  "code": "string",
  "message": "Human-readable message safe to display to customers",
  "fields": {
    "fieldName": "Field-specific validation message"
  }
}
```

Standard status codes:
- `400` — Malformed request or invalid webhook signature (`invalid_webhook`, `invalid_order_id`)
- `401` — Missing or expired Firebase ID token (`unauthenticated`, `invalid_credentials`)
- `403` — Authenticated caller lacks required role or ownership (`forbidden`)
- `404` — Resource or discount code not found (`not_found`, `invalid_discount`)
- `409` — Conflict (`email_taken`, `out_of_stock`, `already_paid`, `not_refundable`)
- `422` — Validation failure (`validation_error`, `empty_cart`, `discount_min_not_met`, `order_unpaid`)
- `429` — Rate limit exceeded (`rate_limited`)
- `503` — Payment provider credentials not configured (`payment_provider_not_configured`)

---

## 2. Authentication & Authorization

### Header Format
Authenticated Express endpoints require:
```
Authorization: Bearer <Firebase_ID_Token>
```
The backend verifies the token via `firebase-admin/auth` (`verifyIdToken`). Roles are **never** trusted from client payloads or claims alone: admin access requires `email_verified === true` and membership in the server-side `ADMIN_EMAILS` allowlist (or `/admins/{uid}` in Firestore rules).

### `POST /api/v1/auth/verify-session`
- **Auth**: Required (`Bearer <Firebase_ID_Token>`)
- **Rate limit**: `authLimiter` (30 requests / 15 min)
- **Request**: `{}`
- **Response `200`**:
```json
{
  "uid": "string",
  "email": "user@example.com",
  "emailVerified": true,
  "role": "customer"
}
```

---

## 3. Payment Architecture (`/api/v1/*`)

ELYON VOSS operates from Sri Lanka and sells internationally. Payment processing uses a provider-independent adapter (`PayHere`, `Stripe`, or `Custom HMAC`).

- **Never simulated**: If `PAYMENT_PROVIDER=none` or provider secrets are missing, `payment-session` returns `503 payment_provider_not_configured`.
- **Idempotency**: Duplicate session requests with the same `Idempotency-Key` return the existing session; orders with `paymentStatus: "paid"` or `"refunded"` return `409 already_paid`.

### `POST /api/v1/orders/:id/payment-session`
- **Auth**: Required (`Bearer <Firebase_ID_Token>`)
- **Rate limit**: `strictLimiter` (20 requests / 15 min)
- **Headers**: Optional `Idempotency-Key: <string>`
- **Request**:
```json
{
  "orderNumber": "EV-10421",
  "amountMinor": 148000,
  "currency": "USD",
  "customerEmail": "client@example.com",
  "customerName": "Amara Okafor",
  "shippingAddress": {
    "firstName": "Amara",
    "lastName": "Okafor",
    "line1": "10 Mercer Street",
    "city": "London",
    "region": "",
    "postalCode": "W1A 1AA",
    "country": "GB",
    "phone": "+447700900100"
  },
  "idempotencyKey": "optional-string"
}
```
- **Response `200`**:
```json
{
  "orderId": "o-abc123",
  "provider": "payhere",
  "sessionId": "ph_o-abc123_1a2b3c4d",
  "redirectUrl": "/api/v1/payments/payhere/redirect/o-abc123"
}
```

### `GET /api/v1/orders/:id/payment-status`
- **Auth**: Required (Order owner or Admin)
- **Response `200`**:
```json
{
  "id": "o-abc123",
  "paymentStatus": "unpaid",
  "status": "pending",
  "provider": "payhere",
  "transactionId": "optional-psp-tx-id"
}
```

### `GET /api/v1/payments/payhere/redirect/:orderId`
- **Auth**: Public (serves short-lived signed PayHere POST auto-submit form for an initiated PayHere session)
- **Response `200`**: `text/html` auto-submitting form to `https://sandbox.payhere.lk/pay/checkout` or `https://www.payhere.lk/pay/checkout`.

### `POST /api/v1/webhooks/payments`
- **Auth**: Provider cryptographic signature verification (never called by frontend)
  - **PayHere**: `application/x-www-form-urlencoded` verified via `md5sig = UPPER(MD5(merchant_id + order_id + payhere_amount + payhere_currency + status_code + UPPER(MD5(PAYHERE_MERCHANT_SECRET))))`
  - **Stripe**: `Stripe-Signature` HMAC-SHA256 verified against raw body with 300s timestamp tolerance
  - **Custom HMAC**: `X-Payment-Signature` HMAC-SHA256 hex digest of raw body
- **PayHere Webhook Payload Example**:
```
merchant_id=121XXXX&order_id=o-abc123&payment_id=32002501&payhere_amount=1480.00&payhere_currency=USD&status_code=2&md5sig=A1B2C3...
```
- **Custom HMAC Webhook Payload Example**:
```json
{
  "eventId": "evt_123456",
  "orderId": "o-abc123",
  "status": "paid",
  "transactionId": "tx_98765",
  "amountMinor": 148000,
  "currency": "USD"
}
```
- **Response `200`**:
```json
{ "ok": true, "orderId": "o-abc123", "paymentStatus": "paid" }
```
(Or `{ "ok": true, "deduplicated": true }` for replay deliveries.)

### `POST /api/v1/admin/orders/:id/refund`
- **Auth**: Required (`Admin` role verified on server)
- **Request**:
```json
{ "amountMinor": 148000, "reason": "Customer return inspected" }
```
- **Response `200`**:
```json
{
  "refundId": "re_12345",
  "provider": "stripe",
  "status": "succeeded",
  "amountMinor": 148000,
  "currency": "USD"
}
```

---

## 4. Public Utility Endpoints (`/api/v1/*`)

### `GET /api/v1/health`
- **Auth**: Public
- **Response `200`**:
```json
{
  "ok": true,
  "mode": "firebase-starter-tier",
  "firebaseProjectId": "oval-ground-xdpgw",
  "paymentProvider": "unconfigured"
}
```

### `POST /api/v1/contact`
- **Auth**: Public (`strictLimiter`)
- **Request**: `{ "name": "string", "email": "string", "topic": "string", "message": "string (min 10 chars)" }`
- **Response**: `204 No Content` (or `422 validation_error`)

### `POST /api/v1/newsletter`
- **Auth**: Public (`strictLimiter`)
- **Request**: `{ "email": "string" }`
- **Response**: `204 No Content` (or `422 validation_error`)

### `POST /api/v1/admin/media`
- **Auth**: Required (`Admin` role verified on server)
- **Rate limit**: `strictLimiter`
- **Request**: Raw binary image body (`image/jpeg`, `image/png`, `image/webp`, or `image/gif`, max 5 MB; verified via file magic bytes)
- **Response `201`**:
```json
{
  "url": "/media/3f2a1b4c-0000-4000-8000-1234567890ab.jpg",
  "filename": "3f2a1b4c-0000-4000-8000-1234567890ab.jpg",
  "contentType": "image/jpeg"
}
```
- **Fallback behavior**: Client uploads attempt Firebase Storage first when available and fall back automatically to `/api/v1/admin/media` on Starter Tier projects where Firebase Storage is not provisioned.

### `DELETE /api/v1/admin/media/:filename`
- **Auth**: Required (`Admin` role verified on server)
- **Rate limit**: `strictLimiter`
- **Params**: `filename` must match `^[a-f0-9-]{36}\.(jpg|png|webp|gif)$`
- **Response**: `204 No Content` (or `400 invalid_filename` / `401` / `403`)

---

## 5. Firestore Collections & Security Rules (`firestore.rules`)

| Collection Path | Read Access | Write Access | Key Invariants |
|---|---|---|---|
| `/admins/{adminId}` | Owner or Admin | Admin only | Verified email required; prevents self-deletion |
| `/users/{userId}` | Owner or Admin | Create: Owner (`role: "customer"`, `ordersCount: 0`); Update: Owner (profile/addresses only) or Admin | Strictly PII-isolated; blocks privilege escalation |
| `/users/{userId}/cart/active` | Owner only | Owner only | Bounded to 50 items; prices recomputed from `/products` |
| `/products/{productId}` | Public (`status == "active"`) or Admin | Admin only | Validated variants, images, slug regex, integer minor-unit prices |
| `/collections/{collectionId}` | Public (`status == "published"`) or Admin | Admin only | Slug regex, desktop `heroImage` + optional `mobileHeroImage`, bounded strings |
| `/orders/{orderId}` | Owner (`customerId == uid`) or Admin | Create: Signed-in owner (`status: "pending"`, `paymentStatus: "unpaid"`); Update: Owner cancel (only while `pending` & `unpaid`) or Admin | Customers cannot mark orders paid or shipped |
| `/inventoryAudits/{auditId}` | Admin only | Create: Admin only (immutable) | Tracks `previousStock`, `newStock`, `actorUid`, `createdAt` |
| `/discounts/{discountId}` | `get`: Public if `active == true`, or Admin; `list`: Admin only | Admin only | Prevents promo code scraping via `list` |
| `/settings/store` | `get`: Public | Admin only | Free shipping threshold, tax rate, low stock threshold |
| `/cms/{cmsId}` | `get`: Public for `published` or Admin; `list`: Admin only | Create/Update: `draft` or `published` by Admin only; Delete: `false` | Validated heroes (<=5), home sections (<=20), announcement, about, footer |
| `/mediaAssets/{assetId}` | Admin only | Create/Delete: Admin only; Update: `false` | Tracks URL, variant (`desktop`/`mobile`/`general`), dimensions, storage provider |
