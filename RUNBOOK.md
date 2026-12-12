# SIKGU runbook

Operational procedures for deploying, monitoring, and troubleshooting SIKGU (see [README.md](README.md) for product overview and [RELEASE.md](RELEASE.md) for the release checklist).

## Runtime topology & auth boundary

- One Cloudflare Worker (`worker/index.ts`, built by `vinext`) serves the app and `/api/sikgu`.
- `.openai/hosting.json` declares D1 (`DB`) and R2 (`UPLOADS`, private receipts).
- Authentication relies on the platform proxy's `oai-authenticated-user-*` headers. Never expose the Worker directly on any origin that does not strip client-supplied `oai-authenticated-user-*` headers.

## Health endpoint

`GET /api/sikgu?action=health` is unauthenticated and runs a 1-row D1 query plus 1-key R2 `list`, returning `200 {"ok":true,"database":"ok","storage":"ok"}` or `503` (`Retry-After: 30`) with `"unavailable"`. Results are cached per isolate for 30 s (`healthCacheMs` in `app/api/sikgu/health.ts`) to prevent unauthenticated DB/R2 amplification. This checks connectivity only, not applied migrations or schema health.

- External uptime monitor: _not yet configured_ (record provider, URL, interval, and alert destination once enabled).
- GitHub `main` branch protection: _not yet enabled_ (require PR + `verify` CI check + enforce for admins once enabled).

## Deploy & client compatibility

Follow [RELEASE.md](RELEASE.md). Always run `npm ci`, `npm test`, `npm run lint`, Playwright CI, `npm audit --omit=dev --audit-level=high`, and `npm audit --json` (reviewing development-only advisories explicitly), confirm `.openai/hosting.json` + all `drizzle/*.sql` migrations are packaged in `dist/.openai/`, apply migrations, run `npm run probe -- https://<origin>` (`"summary":"PASS"`), and verify create/join/approve/chat/receipt upload+delete end-to-end. Invitation responses use absolute `expiresAt` (not `expiresInHours`); advise open tabs to reload after API contract updates.

## Catalog updates (`21` restaurants, `8` pickup points)

Minimums live in `app/sikgu-rules.mjs` (`restaurantMinimums`, `pickupFullNames`); metadata, addresses, fees, and coordinates live in `app/catalog.ts` (`restaurants`, `pickupPoints`). Review Baemin/Coupang minimums each semester (record date in `app/catalog.ts`). Never delete or rename an existing ID used by active/retained rooms (rooms with unknown IDs are hidden from lists) until after the 30-day retention window closes. Update catalog preservation test counts intentionally if adding/retiring entries, then run `node --test`.

## Migrations & rollback

- Edit `db/schema.ts` and generate SQL with `npm run db:generate -- --name <short_name>` (never hand-edit `drizzle/*`; production D1 requires `PRAGMA defer_foreign_keys` rather than toggling `foreign_keys`). Keep migrations additive/forward-only so previous Worker versions still run against newer schemas.
- **Rollback:** Redeploy the previous known-good saved Sites version without rebuilding, then probe `/api/sikgu?action=health`, run `npm run probe -- https://<origin>`, and verify room + receipt lifecycle in a test room before shipping a forward fix. Never edit applied migration history. Rollback rehearsal status: _not yet rehearsed_ (record date, versions, and elapsed time after first drill).

## Logs & error lookup

Server errors log as single JSON lines without PII (`email`, name, or request bodies):

`{"level":"error","reference":"<uuid>","context":"...","error":{...}}`

User-facing errors end with `(오류 코드 XXXXXXXX)` (the first 8 chars of `reference`). Search platform Logs by that 8-char prefix (or by fixed prefixes `"Deferred stale receipt cleanup"`, `"Deferred stale room cleanup"`, `"Deferred previous receipt cleanup"`, `"Deferred receipt commit verification"`, `"Deferred claimed room deletion"`, `"Receipt deletion must succeed before room deletion"`, `"Retention sweep failed"`, `"Health check database probe failed"`, `"Health check storage probe failed"`).

## Operational limits, retention & orphans

- **Retention & sweeps:** Read access expires 30 days after `closes_at`. Once per hour per Worker isolate (triggered by feed traffic — no Worker cron/scheduled trigger is supported or configured; never document a fictitious cron), `retention_sweep` claims and deletes up to `LIMIT 50` expired rooms sequentially (R2 objects before DB row) plus expired `join_requests`. Each sweep emits `{ selected, claimed, deleted, failed, joinRequestsDeleted, durationMs, pending, oldestOverdueMs }` (or `backlog: "unavailable"` if the backlog count query fails); nonzero `pending` can include active `deleting` tombstones, while growing backlogs or `failed > 0` indicate D1/R2 issues.
- **HMAC display key (`app_keys`):** Missing profile names hash to `User-XXXXXX` using the random secret persisted in `app_keys` (`display_label`). Never delete or overwrite that row unless intentionally rotating anonymous labels for new writes.
- **Mutation lock & limits:** `rooms.mutation_token` goes stale after 2 minutes (`deleting` rooms are hidden and reclaimed by retry or sweep). SQL enforces 5 open rooms/host, 15 created rooms per rolling 24h (`maxRoomsCreatedPerDay`), 5 active invites/room (reusing an active token at cap), 10 join requests / 10 min, 30 msgs/min (750 ms cooldown), 2,000 msgs/room, up to 500 surviving messages per account in 24h across rooms (deleting a room frees its messages toward that cap), and 30 s receipt-replacement cooldown.
- **Orphan R2 cleanup:** Only after a grace period past the mutation timeout + upload window, inventory `receipts/<roomId>/` keys against remaining DB `rooms` rows and review candidates before deleting.

## Identity & device release gates

- **Spoof-header gate:** Run `npm run probe -- https://<origin>` against the public URL and every discoverable preview, custom domain, or `workers.dev` origin: synthetic `oai-authenticated-user-*` headers must yield `user: null` on bootstrap and `401` on `create_room` (edge 403 HTML challenges or unobservable alternate origins are inconclusive/unverified, not passes).
- **Browser coverage vs physical iOS:** Playwright runs Chromium with local synthetic APIs; re-verify physical iOS Safari IME, viewport scrolling, and photo-library uploads after UI changes.
- **Cursor & sort semantics:** Bootstrap feed cursors follow the active sort key — `(closes_at, id)` for soonest-closing/deadline sorts, `(remaining_amount, id)` for remaining-amount sorts, and `(created_at, id)` otherwise (note remaining-amount ordering can shift live as members update amounts); chat uses `(created_at, id)`.
