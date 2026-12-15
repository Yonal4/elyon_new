# ELYON VOSS — Luxury fashion e-commerce frontend

React 18 + TypeScript + Vite + React Router. Plain modern CSS (no UI framework).

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build
npm run preview
```

## Architecture

```
src/
  types/models.ts          Domain models (products, customers, orders, cart…)
  services/
    interfaces/            Service contracts (Auth, Product, Cart, Order, Inventory, Payment…)
    api/                   REAL REST implementation (http client + endpoints)
    mock/                  TEMPORARY in-memory implementation
    index.ts               The only thing UI imports; picks api|mock via VITE_DATA_SOURCE
  mockdata/                Seed data + placeholder imagery (mock only, never imported by UI)
  context/                 Auth, Cart, Toast providers (state only, call services)
  components/{ui,layout,shop,admin}
  pages/ and pages/admin/  Route components
  content/policies.ts      Draft legal copy (needs legal review)
  styles/                  base.css (storefront + tokens), admin.css
docs/API_REQUIREMENTS.md   Every backend endpoint with request/response shapes
```

Switching to the real backend: copy `.env.example` to `.env`, set `VITE_DATA_SOURCE=api`
and `VITE_API_BASE_URL`. No component changes needed.

## Routes

Storefront: `/`, `/shop`, `/collections`, `/collections/:slug`, `/product/:slug`, `/search`,
`/cart`, `/checkout`, `/checkout/status/:orderId`, `/login`, `/register`, `/account`,
`/account/orders`, `/account/orders/:id`, `/account/addresses`, `/about`, `/contact`,
`/shipping`, `/returns`, `/privacy`, `/terms`.

Admin (admin role only): `/admin`, `/admin/products|orders|inventory|customers|collections|discounts|analytics|settings`.

## Mock mode (development only)

- Customer: `amara.okafor@example.com` / `demo-password`
- Admin: `admin@elyonvoss.example` / `admin-demo`
- Product images are generated tonal placeholders — real photography must come from the backend/CMS.
- Payments are **never simulated**: the mock payment service always rejects, and checkout
  shows "Payment not completed" with the order left `pending`.
