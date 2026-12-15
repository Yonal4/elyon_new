# ELYON VOSS — Backend API Requirements

This document specifies every endpoint the frontend calls. The frontend's REST
client lives in `src/services/api/` and the TypeScript contracts live in
`src/types/models.ts`; **those files are the source of truth for field names**.
Switch the frontend from mock data to this API with `VITE_DATA_SOURCE=api`
(see `.env.example`).

---

## 1. Conventions

| Topic | Rule |
|---|---|
| Base URL | `VITE_API_BASE_URL` (default `/api/v1`) |
| Format | JSON (`Content-Type: application/json`), UTF-8 |
| Money | `{ "amount": 12345, "currency": "USD" }` — integer **minor units** (cents). Never floats. |
| IDs | Opaque strings |
| Dates | ISO-8601 UTC strings |
| Auth | `Authorization: Bearer <token>` **and/or** an httpOnly session cookie. The client sends `credentials: "include"`, so cookie sessions work (CORS must allow credentials + the exact origin). Prefer httpOnly cookies in production; the bearer token is stored in `localStorage` only as a convenience. |
| Cart identity | Anonymous carts are tracked by a server-set httpOnly cookie. On login, the anonymous cart must be merged into the customer's cart. |
| Authorization | `/admin/*` requires `role: "admin"`. `/account/*`, `/orders*` require a signed-in customer (except `POST /orders`, which supports guest checkout). Return `401` if unauthenticated and `403` if forbidden. |
| Pagination | Query `page` (1-based), `pageSize`. Response: `Paginated<T>` (see §2). |
| Prices | **The server is the source of truth.** The client never sends prices/totals; the server recomputes everything from variant IDs. |

### Error format

All non-2xx responses:

```json
{ "code": "invalid_credentials", "message": "Human readable text safe to display.", "fields": { "email": "Email already in use" } }
```

`fields` is optional (validation errors). Codes the UI currently handles specially:
`unauthenticated` (401), `forbidden` (403), `not_found` (404), `email_taken` (409),
`out_of_stock` (409), `invalid_discount` (404), `discount_min_not_met` (422),
`empty_cart` (422), `invalid_shipping_method` (422), `payment_provider_not_configured` (503).
`message` is always shown directly to the customer, so it must be safe and friendly.

---

## 2. Shared types

```ts
type Money = { amount: number; currency: "USD" };
type Paginated<T> = { items: T[]; total: number; page: number; pageSize: number };

interface Address { id?: string; firstName: string; lastName: string; line1: string; line2?: string;
  city: string; region: string; postalCode: string; country: string /* ISO-3166 alpha-2 */; phone?: string }

interface ProductVariant { id: string; sku: string; size: string; color: string; stock: number; price?: Money }

interface Product { id: string; slug: string; name: string; subtitle: string; description: string;
  details: string[]; materials: string; care: string; price: Money; compareAtPrice?: Money;
  category: string; collectionIds: string[]; images: { url: string; alt: string }[];
  variants: ProductVariant[]; tags: string[]; status: "draft"|"active"|"archived";
  limitedEdition: boolean; editionSize?: number; isNew: boolean; createdAt: string; updatedAt: string }

interface Collection { id: string; slug: string; name: string; season: string; description: string;
  heroImage: { url: string; alt: string }; productCount: number; status: "draft"|"published"; featured: boolean }

interface Customer { id: string; email: string; firstName: string; lastName: string; phone?: string;
  addresses: Address[]; marketingOptIn: boolean; ordersCount: number; totalSpent: Money;
  createdAt: string; role: "customer"|"admin" }

interface CartItem { id: string; productId: string; variantId: string; slug: string; name: string;
  size: string; color: string; image: { url: string; alt: string }; unitPrice: Money; quantity: number; maxQuantity: number }

interface Cart { id: string; items: CartItem[]; discountCode?: string;
  subtotal: Money; discount: Money; shipping: Money; tax: Money; total: Money }

type OrderStatus = "pending"|"paid"|"processing"|"shipped"|"delivered"|"cancelled"|"refunded";
type PaymentStatus = "unpaid"|"authorized"|"paid"|"failed"|"refunded";

interface OrderLine { productId: string; variantId: string; name: string; size: string; color: string;
  image: { url: string; alt: string }; quantity: number; unitPrice: Money }

interface Order { id: string; number: string; customerId: string|null; email: string;
  status: OrderStatus; paymentStatus: PaymentStatus; lines: OrderLine[];
  shippingAddress: Address; billingAddress: Address; shippingMethod: string;
  subtotal: Money; discount: Money; shipping: Money; tax: Money; total: Money;
  trackingNumber?: string; placedAt: string }

interface ShippingMethod { id: string; name: string; description: string; estimatedDays: string; price: Money }

interface Discount { id: string; code: string; type: "percentage"|"fixed"|"free_shipping";
  value: number /* percent 0-100, or minor units for fixed */; minSubtotal?: Money;
  usageLimit?: number; usageCount: number; startsAt: string; endsAt?: string; active: boolean }

interface InventoryItem { variantId: string; productId: string; productName: string; sku: string;
  size: string; color: string; stock: number; lowStockThreshold: number }

interface StoreSettings { storeName: string; supportEmail: string; currency: "USD";
  freeShippingThreshold: Money; taxRate: number /* 0.2 = 20% */; lowStockThreshold: number; maintenanceMode: boolean }
```

---

## 3. Authentication & account

### `POST /auth/login`
Request `{ "email": string, "password": string }`
Response `200` `AuthSession`:
```json
{ "user": Customer, "token": "opaque", "expiresAt": "2026-12-13T00:00:00Z" }
```
Errors: `401 invalid_credentials`. Must be rate limited. Must merge anonymous cart.

### `POST /auth/register`
Request `{ "email", "password" (min 10 chars), "firstName", "lastName", "marketingOptIn": boolean }`
Response `201` `AuthSession`. Errors: `409 email_taken` (with `fields.email`), `422` validation.

### `POST /auth/logout` → `204`
### `GET /auth/session` → `200 AuthSession` or `401`
Used on every page load to restore the session.

### `POST /auth/password-reset`
Request `{ "email" }` → `204`. **Always** return 204 (do not reveal whether the account exists).

### `PATCH /account/profile`
Request `Partial<{ firstName, lastName, phone, marketingOptIn }>` → `200 Customer`

### `POST /account/addresses`
Request `Address` (with `id` = update existing, without = create) → `200 Customer` (full updated customer)

### `DELETE /account/addresses/{id}` → `200 Customer`

---

## 4. Catalogue (public)

### `GET /products`
Query: `q`, `category`, `collection` (slug), `size`, `color`, `minPrice`, `maxPrice` (whole dollars),
`limitedOnly` (bool), `sort` (`featured|newest|price-asc|price-desc`), `page`, `pageSize`, `status`.
Public callers only ever receive `status=active` products; `status` is honoured for admins only.
Response `Paginated<Product>`.
`size` filter must return only products with that size **in stock**. `q` searches name, subtitle, category, tags.

### `GET /products/slug/{slug}` → `Product` (404 if not active)
### `GET /products/{id}` → `Product`
### `GET /products/{id}/related?limit=4` → `Product[]`
### `GET /collections` → `Collection[]` (published only for public; `productCount` counts active products)
### `GET /collections/slug/{slug}` → `Collection`

---

## 5. Cart

Cart is server-owned. Totals (including tax and shipping estimate) are computed by the server.

| Method & path | Request | Response |
|---|---|---|
| `GET /cart` | – | `Cart` (empty cart if none) |
| `POST /cart/items` | `{ variantId, quantity }` | `Cart`. `409 out_of_stock` if stock is 0; quantity is clamped to available stock. Re-adding a variant increments the line. |
| `PATCH /cart/items/{itemId}` | `{ quantity }` (0 removes) | `Cart` |
| `DELETE /cart/items/{itemId}` | – | `Cart` |
| `POST /cart/discount` | `{ code }` | `Cart`. `404 invalid_discount`, `422 discount_min_not_met` |
| `DELETE /cart/discount` | – | `Cart` |
| `DELETE /cart` | – | `Cart` (emptied) |
| `GET /shipping-methods?country=GB` | – | `ShippingMethod[]` |

---

## 6. Checkout, orders & payments

> **No payment is ever simulated by the frontend.** An order becomes `paid` only when
> the backend receives a verified webhook/confirmation from the payment provider.

### Flow
1. `POST /orders` creates a **pending, unpaid** order from the cart and (recommended) reserves stock.
2. `POST /orders/{id}/payment-session` opens a session with the payment provider (e.g. Stripe Checkout).
3. The frontend redirects the browser to `redirectUrl`. The provider's `success_url` must be
   `https://<site>/checkout/status/{orderId}`.
4. The provider calls the backend webhook → backend marks `paymentStatus: "paid"`, `status: "paid"`, decrements stock, clears the cart, sends the receipt.
5. The status page calls `GET /orders/{id}/payment-status` and renders the **server's** answer.

### `POST /orders`
Request:
```json
{ "cartId": "string", "email": "a@b.com", "shippingAddress": Address, "billingAddress": Address, "shippingMethodId": "ship-express" }
```
Response `201 Order` (`status: "pending"`, `paymentStatus: "unpaid"`).
Errors: `422 empty_cart`, `422 invalid_shipping_method`, `409 out_of_stock` (re-validate stock/prices here). Works for guests and signed-in customers.
Guest orders must be readable by the creator through a signed token or cookie bound to the order (see Security).

### `POST /orders/{id}/payment-session`
Request `{}` Response `200`:
```json
{ "orderId": "string", "provider": "stripe", "redirectUrl": "https://checkout.stripe.com/...", "clientSecret": "optional" }
```
Currently the UI handles `redirectUrl`. If only `clientSecret` is returned, the frontend shows an
"embedded elements not integrated" message — add the provider SDK on the frontend if you choose that flow.
Error `503 payment_provider_not_configured` when no provider is configured.

### `GET /orders/{id}/payment-status`
Response `200` `{ "id": string, "paymentStatus": PaymentStatus, "status": OrderStatus }`

### `GET /orders` → `Order[]` (signed-in customer's orders, newest first)
### `GET /orders/{id}` → `Order` (owner only; 404 otherwise)

### Webhook (not called by the frontend)
`POST /webhooks/payments` — verify provider signature; idempotent; the only place an order becomes `paid`.

---

## 7. Misc public

### `POST /contact`
Request `{ "name", "email", "topic", "message" }` → `204`. Rate limit; spam protection recommended.
### `POST /newsletter`
Request `{ "email" }` → `204`. Double opt-in recommended.

---

## 8. Admin API (`role = admin` only)

### Products
- `POST /admin/products` — body = `Product` without `id`, `createdAt`, `updatedAt` → `201 Product`
- `PATCH /admin/products/{id}` — body `Partial<Product>` → `200 Product`
- `DELETE /admin/products/{id}` → `204` (prefer soft delete/archive if the product appears in orders)
- Listing for admin uses `GET /products?status=draft|active|archived&q=…&pageSize=200`.

### Collections
- `POST /admin/collections` — `Collection` without `id`, `productCount` → `201`
- `PATCH /admin/collections/{id}` — `Partial<Collection>` → `200`
- `DELETE /admin/collections/{id}` → `204`
- Admin should also receive `draft` collections from `GET /collections`.

### Orders
- `GET /admin/orders?status=&q=&page=&pageSize=` → `Paginated<Order>` (`q` matches number or email)
- `GET /admin/orders/{id}` → `Order`
- `PATCH /admin/orders/{id}/status` — `{ "status": OrderStatus, "trackingNumber"?: string }` → `200 Order`.
  Backend **must reject** moving an unpaid order to `processing/shipped/delivered`, and should trigger shipping/refund emails and provider refunds where relevant.

### Inventory
- `GET /admin/inventory?q=&lowStockOnly=` → `InventoryItem[]`
- `PUT /admin/inventory/{variantId}` — `{ "stock": number }` → `200 InventoryItem` (record an audit entry)

### Customers
- `GET /admin/customers?q=&page=&pageSize=` → `Paginated<Customer>`
- `GET /admin/customers/{id}` → `Customer`

### Discounts
- `GET /admin/discounts` → `Discount[]`
- `POST /admin/discounts` — `Discount` without `id`, `usageCount` → `201`. Codes unique, stored upper-case.
- `PATCH /admin/discounts/{id}` → `200`; `DELETE /admin/discounts/{id}` → `204`

### Analytics
`GET /admin/analytics/summary?from=YYYY-MM-DD&to=YYYY-MM-DD` → `200`:
```json
{ "range": { "from": "…", "to": "…" }, "revenue": Money, "orders": 0, "averageOrderValue": Money,
  "newCustomers": 0, "conversionRate": 0.021,
  "revenueSeries": [ { "date": "2026-12-01", "revenue": 123400, "orders": 3 } ],
  "topProducts": [ { "productId": "…", "name": "…", "units": 4, "revenue": Money } ],
  "channels": [ { "name": "Direct", "share": 0.42 } ] }
```
Revenue counts **paid** orders only. `conversionRate` (0–1) and `channels` need analytics instrumentation; the UI hides them when empty/zero.

### Settings
- `GET /admin/settings` → `StoreSettings`
- `PATCH /admin/settings` — `Partial<StoreSettings>` → `200 StoreSettings`

---

## 9. Security & operational requirements

- Hash passwords with Argon2id/bcrypt; enforce min 10 characters; rate-limit auth, contact and discount-code endpoints.
- Verify payment webhooks with the provider's signing secret; make handling idempotent.
- Recompute all prices, discounts, tax and shipping server-side; never trust client numbers.
- Enforce object-level authorization (customers can only read their own orders/addresses).
- CSRF protection if cookie sessions are used (SameSite=Lax/Strict + CSRF token for state-changing requests).
- CORS: allow only the storefront origin with credentials.
- Do not expose admin fields (cost, internal notes) on public endpoints.
- Images: product `images[].url` must be absolute or root-relative HTTPS URLs (CDN). The mock layer generates tonal placeholder artwork; **real photography must be supplied**.
- Stock: decrement on confirmed payment (or reserve on order creation with expiry).
- Legal pages (`src/content/policies.ts`) are draft copy and require legal review.

## 10. Not yet covered (future work)

Password-reset completion page (`/reset-password?token=`), email verification, order-confirmation emails,
tax/duty calculation by region, gift cards, wishlist, multi-currency, product reviews, admin audit log, CMS for editorial content.
