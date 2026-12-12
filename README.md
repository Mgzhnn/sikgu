# SIKGU 식구 — 혼자 넘기 어려운 최소 주문금액, 같이.

Group food-delivery coordination for the DGIST campus. Students choose one of 21 nearby restaurants and 8 pickup points, gather an order, and coordinate privately before the host orders through Baemin or Coupang Eats.

![SIKGU — DGIST 공동주문](public/og.png)

## How it works

1. **Open a room:** Choose a restaurant, pickup point, server-timed 20 / 30 / 45 minute recruitment period, capacity (2–8), and optional note.
2. **Gather members:** Request approval or accept a host invite. Approval, capacity, and deadlines are checked atomically inside the database write. Removed members cannot reuse invites; rejected requesters see "거절됨" and may re-request. Hosts can close recruitment early or extend it by 15 minutes up to twice (until 10 minutes past the deadline).
3. **Pool amounts:** Approved members (or the host for them) enter individual order amounts; the room total is derived inside the same DB write as every amount or membership change.
4. **Compare ordering apps:** Each delivery app shows its own minimum, remaining amount, and estimated fee (e.g., memberships apply per app only). Confirm live prices and fees inside the delivery app before ordering.
5. **Coordinate privately:** Approved members use private room chat; the host records paid total, expected arrival, and a PNG receipt. Chat, amounts, and receipts remain accessible for 30 days after recruitment closes (with "load more" pagination), after which physical deletion occurs best-effort on feed traffic (see [RUNBOOK.md](RUNBOOK.md)).

SIKGU coordinates orders only; it does not place delivery orders, process payments, or compute individual settlements.

## Security, invites & privacy

- **Invites & navigation:** Invite expiry is bounded by the room deadline; tokens are stripped from the URL before the initial API call. Pending invitations show explicit account + room confirmation before acceptance. Hosts recovering an invite at the 5-link limit reuse an existing active link.
- **Pagination & polling:** Public rooms page up to 100 (`(closes_at, id)` for deadline/soon-closing sort, `(remaining_amount, id)` for remaining-amount sort, or `(created_at, id)`), My Rooms up to 50 (`(created_at, id)`), and chat up to 200 messages (`(created_at, id)`). Polling pauses in hidden tabs, backs off on errors, and stops on unmount.
- **Privacy & rate limits:** Display names are masked (`김*수`, `Jonathan S.`, or HMAC `User-XXXXXX` keyed by a server secret in `app_keys`); emails are never serialized to other users. Chat writes re-verify approved membership in SQL and enforce 2,000 messages/room, up to 500 surviving messages per account within a rolling 24 hours across active rooms (deleting a room frees its messages toward that cap), 30/min, and 750 ms cooldown; join requests cap at 10 per user per 10 minutes; hosts cap at 5 open rooms and 15 created rooms per rolling 24 hours. Receipts are client re-encoded and server-validated as sanitized PNGs (metadata stripped, CRC checked, size/pixel limits).

## Development & verification

Requires Node.js >= 22.13 runtime (`>= 22.18` for tests using native TS type-stripping) and versions pinned in `package-lock.json`.

```bash
npm ci
npm run dev -- --host 127.0.0.1 --port 3000
npm test                    # production build, TypeScript, Node/SQLite tests
npm run lint
npx playwright install chromium
npm run test:browser        # Chromium UI against local synthetic API responses
npm audit --omit=dev --audit-level=high
npm audit --json            # full/dev dependency advisory review
npm run probe -- https://<origin>   # identity boundary probe against deployed origin
npm run db:generate -- --name descriptive_change
```

Local Vite binds simulated D1/R2 without emulating the production Sites auth proxy; API and Playwright tests use synthetic local identities and stubbed responses and do not replace live origin probing or physical iOS keyboard/photo-picker verification.

## Architecture

| Layer | Implementation |
| --- | --- |
| UI | React 19, vinext (Next.js on Cloudflare Workers), Tailwind CSS v4 |
| Database | D1 / SQLite, Drizzle ORM & generated migrations (`drizzle/`) |
| Storage | R2 private receipt objects (`UPLOADS`) |
| Auth | Platform-injected Sign in with ChatGPT proxy headers (`oai-authenticated-user-*`) |
| Verification | Node/SQLite behavioral suites, timer tests, Playwright Chromium |

```text
app/
  page.tsx                 # Main workspace shell composing hooks, views, modals
  hooks/                   # use-feed, use-session, use-room-actions, use-current-pickup
  views/, modals/, components/
  lib/                     # api.ts (401 -> sign-in), pool-status.ts
  room-hub.tsx, room-ui.tsx, catalog.ts, types.ts, continuations.ts, chatgpt-auth.ts
  *.mjs                    # Shared isomorphic rules: sikgu-rules, receipt-image, name-mask,
                           # polling, message-history, invite-continuation, order-estimates
  api/sikgu/               # route.ts dispatcher, health, feed, rooms, chat, receipts,
                           # invites, pagination, retention, lock, responses, shared
db/, drizzle/              # Drizzle schema and generated SQLite migrations
worker/, build/            # Cloudflare Worker entrypoint & Sites packaging Vite plugin
verification/identity-probe.mjs  # Deployed origin auth-boundary probe
tests/, browser-tests/     # API/HTML/receipt/migration tests and Playwright spec
```

## Hosting & releases

`.openai/hosting.json` binds `DB` and `UPLOADS`. **Latest deployed release:** `sites-v30` (`a8ab12f`, Sites release merge `853607a`) on 2026-10-27 at `https://sikgu-dgist.ugrp44group.chatgpt.site`. A GitHub push does not deploy to Sites; see [RUNBOOK.md](RUNBOOK.md) for operations/monitoring/rollback and [RELEASE.md](RELEASE.md) for the release checklist and tag history.
