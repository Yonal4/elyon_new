# ELYON VOSS — Persistent Media Storage & Cloudflare R2 Architecture

## 1. Overview

ELYON VOSS uses **Cloudflare R2** (via its S3-compatible API) for persistent media object storage and public delivery over a custom domain, paired with **Cloud Firestore** (`mediaAssets`) for structured metadata and storage key tracking.

Key properties:
- **Zero local filesystem dependency for new uploads**: `POST /api/v1/admin/media` uploads directly from the Node.js backend to Cloudflare R2 and never writes new uploads to `uploads/`.
- **Strict validation & sanitization**: Every upload is checked for size (`<= 5 MB`), magic-byte signature (`JPEG`, `PNG`, `WebP`, `GIF`), pixel bounds (`<= 40 MP` input / `<= 20,000px` dimension), orientation normalization, EXIF/XMP/IPTC/ICC metadata stripping, and safe re-encoding via `sharp`.
- **Unique immutable object keys**: Objects are written under `<folder>/<YYYY-MM>/<uuid>.<ext>` with `Cache-Control: public, max-age=31536000, immutable`.
- **Server-side credential isolation**: R2 credentials (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_BASE_URL`) remain strictly on the server and are never exposed to the browser bundle.

---

## 2. Cloudflare R2 Setup Instructions

1. **Create an R2 Bucket** in the Cloudflare Dashboard (e.g. `elyon-voss-media`).
2. **Connect a Custom Domain** to the bucket (e.g. `https://media.elyonvoss.com`) under *Bucket → Settings → Public access → Custom Domains*.
3. **Create an R2 API Token** under *R2 → Manage R2 API Tokens* with **Object Read & Write** permissions scoped strictly to that bucket.
4. **Configure Server Environment Variables** (see `.env.example`):

```env
R2_ACCOUNT_ID=your_cloudflare_account_id
R2_ACCESS_KEY_ID=your_r2_access_key_id
R2_SECRET_ACCESS_KEY=your_r2_secret_access_key
R2_BUCKET_NAME=elyon-voss-media
R2_PUBLIC_BASE_URL=https://media.elyonvoss.com
```

> **Important**: R2 uploads remain disabled (returning `503 storage_not_configured`) until all five `R2_*` variables are configured with real credentials and verified with a live upload/read/delete test.

---

## 3. API Endpoints

All admin media routes require a verified Firebase ID token (`Authorization: Bearer <token>`) belonging to an authorized administrator.

| Method & Path | Purpose | Error Handling |
| :--- | :--- | :--- |
| `POST /api/v1/admin/media?folder=...&replaceKey=...` | Validates, strips metadata, re-encodes, and uploads image to R2. Optionally cleans up unreferenced `replaceKey`. | `401` unauthenticated, `403` non-admin, `413` structured JSON if `> 5 MB`, `415` invalid signature/corrupt data, `503` if R2 not configured |
| `DELETE /api/v1/admin/media?key=...` | Checks Firestore (`products`, `collections`, `cms/draft`, `cms/published`) and deletes the R2 object only if unreferenced (unless `rollback=1`). | `409 media_in_use` if still referenced, `400` invalid key |
| `POST /api/v1/admin/media/cleanup` | Scans R2 objects against Firestore references and removes abandoned unreferenced objects older than `minAgeMinutes` (default `60`, supports `dryRun: true`). | `503` if R2 not configured |
| `POST /api/v1/admin/media/migrate-legacy` | Non-destructively uploads legacy `uploads/*` files to R2 (`legacy-media/<filename>`) and optionally updates Firestore URLs. | `503` if R2 not configured |
| `GET /media/:filename` | Legacy compatibility route: serves existing local file if present, redirects `302` to migrated R2 `legacy-media/<filename>` if present, or returns `404` JSON. | Never falls through to SPA `index.html` |

---

## 4. Safe Deletion, Replacement & Orphan Cleanup

1. **Failed Metadata Write Rollback**: If uploading to R2 succeeds on the backend but creating the `mediaAssets/{id}` record in Firestore fails, the client immediately triggers `DELETE /api/v1/admin/media?rollback=1` to delete the orphaned R2 object.
2. **Modal Cancel / Replace Cleanup**: In `AdminCatalog` (`ProductModal`) and `AdminOps` (`CollectionModal`), images uploaded during an editing session are tracked and automatically removed if the admin replaces them before saving or cancels the modal.
3. **Reference Guard on Delete**: `DELETE /api/v1/admin/media` verifies the asset URL and storage key against Firestore `products`, `collections`, `cms/draft`, and `cms/published` before removing the object from R2, returning HTTP `409 Conflict` if still referenced.
4. **Scheduled / Manual Abandoned Upload Cleanup**: Admins can trigger `Clean up abandoned` from **Studio Admin → Website CMS → Media Library** (or call `POST /api/v1/admin/media/cleanup`) to prune unreferenced R2 objects older than 60 minutes.

---

## 5. Admin Allowlist Consistency (`ADMIN_EMAILS` vs Firestore `/admins/{uid}`)

- Backend routes verify Firebase ID tokens via `firebase-admin` (`verifyIdToken`) and grant admin access if the verified email is in `ADMIN_EMAILS` **or** if `/admins/{uid}` exists in Firestore (verified via the caller's ID token against the Firestore REST API, requiring no extra GCP IAM changes).
- Firestore Security Rules evaluate `isAdmin()` using the bootstrapped owner email or `/admins/{uid}`.
- `POST /api/v1/auth/verify-session` reports `allowlistConsistent: false` if an account was added to `ADMIN_EMAILS` on the server without a matching `/admins/{uid}` document in Firestore, so operators know to add `/admins/{uid}` before that user performs Firestore admin writes.

---

## 6. Migration Plan for Existing `/media/<filename>` Images

Existing images stored under `uploads/` (for example `/media/83611c3b-20c4-4f1d-b480-263df748b0a5.jpg`) are **never deleted automatically**.

### Step-by-Step Non-Destructive Migration
1. **Configure real `R2_*` credentials** in your deployment environment.
2. **Dry-run the migration**:
   - Via CLI: `npx tsx scripts/migrate-media-to-r2.ts --dry-run`
   - Or via API: `POST /api/v1/admin/media/migrate-legacy` with `{ "dryRun": true, "updateFirestore": false }`
3. **Upload legacy files to R2** (non-destructive; keeps `uploads/` files intact):
   - Via API (recommended, also rewrites Firestore references): `POST /api/v1/admin/media/migrate-legacy` with `{ "dryRun": false, "updateFirestore": true }`
   - Objects are stored at `legacy-media/<filename>` in R2.
4. **Verify**:
   - Confirm every product, collection, and CMS image loads over `https://<R2_PUBLIC_BASE_URL>/legacy-media/<filename>`.
   - Confirm old `/media/<filename>` links continue working (served locally while present, or `302` redirected to R2 once local files are retired).
5. **Decommission local `uploads/`** only after confirming 100% of Firestore documents point to `R2_PUBLIC_BASE_URL` and legacy redirects succeed.
