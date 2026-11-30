# AR Showroom — Vercel-only deployment

The AR Showroom runs on the existing Vercel project and does not call the DENTAI FastAPI service, Railway, or the DENTAI SQL database. The API is implemented as a Vercel Node.js Function under `api/ar-showroom/[...path].js`; store metadata is persisted in Upstash Redis over its HTTPS REST API. Model/audio assets remain on the user's external HTTPS CDN.

## Architecture

- Frontend: existing Vite/React app, rendered only when the host is `ar.teta2.com` (and the feature preview hostname).
- API: Vercel Function at `/api/ar-showroom/*`; no separately managed server.
- Metadata: Upstash Redis key `teta2:ar-showroom:stores`, containing at most 50 store records.
- Admin auth: environment-backed username/password, HMAC-signed 8-hour session in an HttpOnly, Secure, SameSite=Lax cookie. The browser never stores the password or session token in localStorage/sessionStorage.
- Public URLs: `https://ar.teta2.com/s/<slug>`.
- Android: Google Scene Viewer with the GLB URL and optional audio URL.
- iPhone/iPad: Apple Quick Look using the final USDZ URL with audio already packaged into USDZ.

Vercel Functions are server-side functions hosted by Vercel, not a separate Railway service. Shared store data requires the external Redis metadata store; a static-only browser app cannot securely authenticate an administrator and share data across devices.

## One-time setup

1. In Upstash Console, create a Redis database in a region close to the Vercel deployment. Copy its HTTPS REST URL and standard REST token.
2. In Vercel → DENTAI project → Settings → Environment Variables, add the following to **Production** and **Preview** as appropriate:

   - `AR_ADMIN_USERNAME` — administrator username.
   - `AR_ADMIN_PASSWORD` — a new strong password. Do not reuse a password posted in a chat.
   - `AR_SESSION_SECRET` — at least 32 random characters, unique and private.
   - `UPSTASH_REDIS_REST_URL` — Upstash HTTPS REST endpoint.
   - `UPSTASH_REDIS_REST_TOKEN` — Upstash standard REST token.

3. Redeploy the Vercel project after adding/changing environment variables.
4. Keep `ar.teta2.com` assigned to this Vercel project. No DNS change is needed while Vercel reports the domain as valid.
5. Test `https://ar.teta2.com/api/ar-showroom/admin/session` while logged out; it should return HTTP 401. Then open `https://ar.teta2.com/` and sign in.

## Admin API

- `POST /api/ar-showroom/admin/login`
- `POST /api/ar-showroom/admin/logout`
- `GET /api/ar-showroom/admin/session`
- `GET /api/ar-showroom/admin/stores`
- `POST /api/ar-showroom/admin/stores`
- `PATCH /api/ar-showroom/admin/stores/:id`
- `DELETE /api/ar-showroom/admin/stores/:id`
- `GET /api/ar-showroom/public/:slug`

The admin can create up to 50 stores, edit their names/assets/active state, copy their dedicated public URLs, and delete records. Public records expose only the asset URLs and store name.

## Asset requirements

- All model/audio URLs must be public HTTPS URLs with no embedded credentials.
- Android requires a GLB asset. Audio is optional and is passed separately to Scene Viewer.
- iPhone/iPad requires the final USDZ with audio already packaged into the USDZ.
- This app stores URLs only; it does not upload or proxy large 3D assets.

## Operational notes

- Do not put any admin password, Redis token, or session secret in frontend source or Vite variables.
- The Upstash standard token is server-only. Never expose it in a browser.
- Automatic native-app handoff may be blocked by mobile browsers; the page retains a visible user-gesture launch link.
- The API uses a short login rate limit and same-origin checks for write operations.
