# AR Showroom deployment

The AR Showroom is a separate application surface on the existing DENTAI frontend deployment. It uses the existing FastAPI backend and control-plane database; it does not use clinic databases.

## Required backend environment

Set these variables in the DENTAI backend deployment (Railway):

- `AR_ADMIN_USERNAME=typhon_namira`
- `AR_ADMIN_PASSWORD=<new long random password>`

Do not commit the password. The AR login is rate-limited and issues an eight-hour signed bearer session. The password supplied in chat must be rotated before production use.

## Database migration

Run the control-plane migration against the existing control database:

```bash
MIGRATION_PLANE=control DATABASE_URL="$CONTROL_DATABASE_URL" uv run alembic upgrade head
```

Do not run this migration against a clinic/tenant database.

## Vercel domain

The frontend project root is `frontend-test`. Add `ar.teta2.com` as a custom domain to the same Vercel project that serves the DENTAI frontend. Configure the DNS record using the exact target Vercel displays for that project, then wait for domain verification and TLS provisioning.

The existing Vercel rewrites route `/api/*` to the backend and all other paths to the SPA. On `ar.teta2.com`, the frontend renders the AR Showroom application instead of the dental clinic application.

## URLs

- Admin: `https://ar.teta2.com/`
- Public store: `https://ar.teta2.com/s/<slug>`

Each store requires:
- Android GLB HTTPS URL
- Optional Android audio HTTPS URL
- Final iPhone USDZ HTTPS URL (audio already packaged inside the USDZ)

The API supports up to 50 stores. Slugs are immutable after creation to keep public links stable. Pausing a store makes its public link unavailable without deleting its configuration.

## Runtime notes

- Android links use Google Scene Viewer. Its `sound` parameter is optional and follows Scene Viewer's audio/animation behavior.
- iPhone links use Apple AR Quick Look via an `a rel="ar"` link. The final USDZ must already contain valid audio assets and USD audio behavior.
- Native AR launch and camera permissions remain subject to the OS/browser's user-interaction requirements.
- Test on physical iPhone and Android devices before sharing production links.

## Rollout checklist

1. Set backend environment variables and rotate the admin password.
2. Run the control-plane migration.
3. Deploy the backend branch/merge.
4. Deploy the Vercel frontend.
5. Add and verify `ar.teta2.com` in Vercel and DNS.
6. Create one test store and validate iPhone Quick Look and Android Scene Viewer.
7. Only then onboard the remaining stores.
