# Private portal (PM dashboard)

`/portal` is a sign-in-only, read-only PM dashboard: open Jira tickets, PRs awaiting review and RAID items.
The data comes from the local Relay app (`~/Github/relay`), which pushes a small signed snapshot to the site.
No GitHub, Jira or Slack token ever reaches the site or the browser, and Relay itself is never exposed.

```
Relay (your Mac) ──reads──► GitHub / Jira (your tokens stay in relay/.env)
      │ builds a sanitised snapshot (keys, titles, statuses, names, links only)
      │ HMAC-SHA256 signed with SITE_SNAPSHOT_SECRET, every 15 min
      ▼
POST https://www.adritash.com/api/portal/snapshot   (write-only, no GET)
      │ checks signature + 5-min timestamp window, validates a strict schema,
      │ only github.com / *.atlassian.net links, 256 KB cap, rejects older snapshots
      ▼
Upstash Redis (one key, 14-day expiry) ──► /portal (server-rendered after sign-in)
```

## Sign-in

- Accounts live in the `PORTAL_USERS` env var (JSON array). Passwords are scrypt-hashed; an authenticator
  (TOTP) code is required when the user has a `totpSecret` (the generator adds one by default).
- Session: HttpOnly, Secure, SameSite=Lax, `__Host-` cookie signed with `PORTAL_SESSION_SECRET`, 12 hours.
- Rate limits: 10 attempts per IP and 5 per email per 15 minutes (shared across instances when Upstash is set).
- Sign everyone out: rotate `PORTAL_SESSION_SECRET`. Sign one user out: bump their `sessionVersion`.
- `/portal` is `noindex`, `no-store`, disallowed in robots.txt, absent from the sitemap and the nav.

### Adding a client later

```bash
npm run portal:add-user -- --email client@example.com --name "Client" --role client --projects RELAY,adritash/website
```

Add the printed object to the `PORTAL_USERS` array. A client only sees Jira items whose key starts with a listed
project and PRs in a listed repo. The owner sees everything.

## Environment variables (Vercel → Project → Settings → Environment Variables, Production, mark Sensitive)

| Name | Value |
|---|---|
| `PORTAL_USERS` | `[ … ]` output of `npm run portal:add-user` |
| `PORTAL_SESSION_SECRET` | from `npm run portal:add-user -- --new-secrets` |
| `PORTAL_INGEST_SECRET` | from the same command; also goes into Relay's `.env` as `SITE_SNAPSHOT_SECRET` |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Upstash free database (or `KV_REST_API_URL` / `KV_REST_API_TOKEN` from Vercel's Upstash integration) |

Locally, without Upstash, snapshots are stored in `.portal-data/snapshot.json` (git-ignored).

## Tests

`tests/portal.spec.ts` (Playwright) runs against a server started with test-only values; it is skipped otherwise.
Needed: `PORTAL_TEST_EMAIL`, `PORTAL_TEST_PASSWORD`, `PORTAL_TEST_TOTP`, `PORTAL_INGEST_SECRET`, optionally
`PORTAL_TEST_CLIENT_EMAIL`. Run `BASE_URL=http://localhost:3100 npx playwright test tests/portal.spec.ts`.
