# ELYON VOSS — Firestore Security Specification (Phase 0)

## Data Invariants
1. **Strict RBAC**: Only verified studio admins (`sujaniweerasooriya987@gmail.com` with `email_verified == true` or existence in `/admins/{uid}` with `email_verified == true`) may create, update, or delete `/products`, `/collections`, `/discounts`, `/settings`, `/inventoryAudits`, or `/admins`.
2. **No Self-Assigned Admin Roles**: A newly registered user creating `/users/{userId}` MUST have `id == request.auth.uid`, `role == 'customer'`, `ordersCount == 0`, and `totalSpent.amount == 0`, and cannot modify `role`, `ordersCount`, `totalSpent`, or `email` on update.
3. **PII Isolation**: `/users/{userId}` and `/orders/{orderId}` contain PII (`email`, `phone`, `addresses`) and are strictly readable only by the owning user (`request.auth.uid == userId` / `resource.data.customerId == request.auth.uid`) or an admin. Blanket `allow list: if isSignedIn();` is forbidden.
4. **Order Integrity & Payment Guard**: Customers may only create `/orders/{orderId}` with `customerId == request.auth.uid`, `status == 'pending'`, and `paymentStatus == 'unpaid'`. Customers can never mark an order `paid`, `processing`, `shipped`, `delivered`, or `refunded`. Only admins can update fulfillment/payment states.
5. **Discount Enumeration Prevention**: Public callers may `get` an active `/discounts/{discountId}` by exact code ID, while `allow list` on `/discounts` is strictly admin-only.
6. **Bounded Arrays & Strings**: Every string has an explicit `.size()` bound, every array has a bounded `.size()`, and every document ID path parameter is validated via `isValidId()`.

## Dirty Dozen Adversarial Payloads
1. **Privilege Escalation on Signup**: `POST /users/{uid}` with `{ ..., role: "admin" }` -> `PERMISSION_DENIED`.
2. **Role Mutation on Profile Update**: `PATCH /users/{uid}` changing `role` to `"admin"` -> `PERMISSION_DENIED`.
3. **Cross-User PII Read**: Signed-in User A calls `get /users/{userB}` -> `PERMISSION_DENIED`.
4. **Blanket User List Scraping**: Signed-in non-admin calls `list /users` without `where('id', '==', uid)` -> `PERMISSION_DENIED`.
5. **Email Spoofing Admin Bypass**: Token has `email: "sujaniweerasooriya987@gmail.com"` with `email_verified: false` attempting write to `/products/p-1` -> `PERMISSION_DENIED`.
6. **Shadow Ghost Field Injection**: Creating `/users/{uid}` with extra field `isVip: true` -> `PERMISSION_DENIED`.
7. **Client Forged Paid Order**: Creating `/orders/{orderId}` with `status: "paid"` or `paymentStatus: "paid"` -> `PERMISSION_DENIED`.
8. **Customer Order State Shortcutting**: Customer updating `/orders/{orderId}` from `pending` to `shipped` -> `PERMISSION_DENIED`.
9. **Cross-Customer Order Read**: User A attempting `get /orders/{orderOfUserB}` -> `PERMISSION_DENIED`.
10. **Unauthenticated Product Mutation**: Anonymous caller attempting `update /products/p-1` price to `$0.01` -> `PERMISSION_DENIED`.
11. **Discount Enumeration**: Non-admin attempting `list /discounts` -> `PERMISSION_DENIED`.
12. **Resource Poisoning via Oversized ID**: Single-document write to `/orders/${'a'.repeat(512)}` -> `PERMISSION_DENIED`.
