# Private portal (project status for clients)

`/portal` is a sign-in-only, read-only project status page. It explains every open ticket, code review and
RAID item in plain words: what is happening, who it is waiting on, and whether it is on track. It is built
as a multi-customer product: each customer company is a **workspace** with its own members, data and secrets.

Product code lives in `src/portal/` (logic in `lib/`, UI in `components/`) and never imports from the
marketing site; `src/app/portal/*` and `src/app/api/portal/*` are thin routes. That keeps it liftable into
its own app later.

```
Agent (Relay on the customer's machine) ──reads──► GitHub / Jira (tokens stay on that machine)
      │ sanitised snapshot: keys, titles, statuses, names, review/check state, dates, links
      │ X-Portal-Workspace: <id>, HMAC-SHA256 signed with that workspace's own secret, every 15 min
      ▼
POST /api/portal/snapshot   (write-only, no GET)
      │ signature + 5-min window, strict schema v2, link host allowlist, 256 KB cap, newest wins
      ▼
Store, keyed portal:ws:<id>:… (snapshot + one digest per day for "what changed this week")
      ▼
/portal → plain-language engine (src/portal/lib/explain.ts) → dashboard for members of that workspace
```

## What the page shows

1. A headline sentence ("3 items need action now and 2 are worth watching…") with counts.
2. **Needs attention**: red and amber items, most urgent first, each with what is happening, why, and who has to act.
3. **Who is waiting on whom**: items grouped by the person holding them.
4. **Projects**: one card per Jira project / repo, coloured by its most urgent item, with the next due date.
5. **What changed** since about a week ago: new, closed, newly at risk, improved.
6. **Everything open**: searchable, filterable by kind and status.
7. A glossary of every term used.

The rules (thresholds in days) live in `DEFAULT_THRESHOLDS` in `explain.ts` and can be overridden per workspace.
Each rule has a unit test in `tests/unit/explain.test.mjs`.

## Configuration (Vercel → Project → Settings → Environment Variables, Production, mark Sensitive)

| Name | Value |
|---|---|
| `PORTAL_SESSION_SECRET` | from `npm run portal:add-user -- --new-secrets` |
| `PORTAL_WORKSPACES` | JSON array, one entry per customer (see below). Optional while there is only the default `adritash` workspace, which then uses `PORTAL_INGEST_SECRET`. |
| `PORTAL_INGEST_SECRET` | only for the single-workspace setup above |
| `PORTAL_USERS` | JSON array of accounts from `npm run portal:add-user` |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Upstash free database (or `KV_REST_API_URL` / `KV_REST_API_TOKEN` from Vercel's Upstash integration) |

A workspace entry:

```json
{ "id": "adritash", "name": "Adritash", "ingestSecret": "<32+ chars>", "timeZone": "Asia/Kolkata",
  "aliases": { "draj21": "Raj", "Dwaipayan Rajguru": "Raj" },
  "thresholds": { "reviewAmberDays": 2, "reviewRedDays": 5 } }
```

`aliases` merge a person's GitHub login and Jira name so "Who is waiting on whom" shows them once.

Locally, without Upstash, data is stored in `.portal-data/` (git-ignored).

## Onboarding a new customer

```bash
npm run portal:add-user -- --new-workspace acme --name "Acme Ltd"
npm run portal:add-user -- --email ana@acme.com --name "Ana" --workspace acme --role viewer
```

1. Add the printed workspace to `PORTAL_WORKSPACES` and the user to `PORTAL_USERS`, then redeploy.
2. Give the customer's agent `SITE_SNAPSHOT_WORKSPACE=acme` and its `SITE_SNAPSHOT_SECRET`.
3. To give an existing person access to another workspace, add a membership to their entry; they get a workspace switcher.
4. `--projects ACME,acme/api` limits a viewer to those Jira projects and repos.

Phase 2 replaces steps 1–2 with invites and direct GitHub/Jira connections (see the plan doc).

## Sign-in and separation

- scrypt passwords, optional (default on) authenticator codes, signed `__Host-` HttpOnly session cookie, 12 hours.
- The session names one workspace; membership is re-checked on every request, so removing someone takes effect at once.
- Rate limits: 10 attempts per IP and 5 per email per 15 minutes; 30 ingest calls per IP per 10 minutes.
- Sign everyone out: rotate `PORTAL_SESSION_SECRET`. One user: bump their `sessionVersion`.
- `/portal` is `noindex`, `no-store`, disallowed in robots.txt, absent from the sitemap and nav.

## Tests

- `npm run test:unit`: the plain-language engine (Node's built-in runner, no extra packages).
- `tests/portal.spec.ts` (Playwright): sign-in, ingest checks, cross-workspace isolation, viewer scoping, the
  dashboard. Runs against a server started with test-only values; skipped otherwise. See the header of the file
  for the variables, then `BASE_URL=http://localhost:3100 npx playwright test tests/portal.spec.ts`.
