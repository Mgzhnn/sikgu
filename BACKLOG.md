# SIKGU backlog

Work found after [COMPLETION.md](COMPLETION.md) was closed (2026-10-05). Nothing
here blocks `v1.0.0`; COMPLETION.md stays the definition of done.

## 2026-10-22 review

Four read-only reviews (server, client, tests/CI, docs) were checked and fixed
on `fix/review-2026-10-22`. Each fix has a test that fails on the code before it.

Fixed:

- Room sheet reloaded about every 30 seconds behind the user (chat jumped to
  the top, the phone keyboard closed); 저장 on an untouched amount erased it;
  a pending room opened from 내 정보 showed as closed during a home search; the
  member panel collapsed to 68–119px on phones.
- Join-request limit counted membership rows (cancel reset it; own rooms and
  invites used it up) — now a `join_requests` log, migration 0007. Reopening
  closed rooms could put 15 rooms in the feed for one host. A new invite link
  could keep the deadline from before a simultaneous extension.
- CI's npm 10.9 ignored `strict-allow-scripts`; `npm ci` failed on macOS with
  npm 11 (fsevents); builds and browser tests rewrote committed evidence files;
  a stray `test.only` passed CI; `npm start` could not run.
- Dialog close scrolled from the top; long chat links scrolled sideways; three
  contrast failures; search placeholder offered menu search; wrong og.png size.
- Browser storage that throws is now tested in a real browser, and the catalog
  count test RUNBOOK describes exists.
- Two production advisories published on 2026-10-22 failed CI's audit:
  `sharp` <0.35.5 (GHSA-wq5f-xc86-pv6w, via next) and `source-map-js` 1.2.1
  (GHSA-68fv-2mgg-jv7q, via postcss). `source-map-js` moved to 1.2.2 within its
  range; `sharp` is overridden to 0.35.5 because miniflare pins 0.35.4 exactly
  and npm shares that copy with next. Drop the override once miniflare allows it.

Open:

- [x] **Deploy:** Sites version 29 (`sites-v29`) shipped migrations 0007–0009
  on 2026-10-24 ([RELEASE.md](RELEASE.md) release log). Still open from that
  release: observing the three new indexes, alternate origins (D3) and the log
  check (D5).
- [x] **Evidence:** module inventories, dependency reachability and catalog
  preservation regenerated from `sites-v29` on 2026-10-24. Screenshots were
  not regenerated (browser tests run in CI, not on the shared server).
- [ ] **Structural tests:** 45 tests in `tests/rendered-html.test.mjs` and
  `tests/sikgu.test.mjs` assert on source text while their names describe
  behaviour. Convert the ones guarding user-visible behaviour to browser tests
  (the storage case is done), or rename them as structural checks.

## 2026-10-26 review

A read-only review of `main` at `15dc560` (server, client, CI, the live site
at version 29). Build, typecheck, lint, the 131 Node tests and the production
audit passed; CI was green; the live health check answered ok. No
authorization bypass, injection or race in the capacity, deadline and
rate-limit checks was found. Server findings were reproduced with the SQLite
harness; client findings were traced in the code, the layout ones also
rendered in Chromium.

Fixed:

- The member amount field was about 22px wide, live since version 28. A
  member row is a three-column grid (`34px 1fr auto`) and the amount form's
  flex rules (`flex-basis: 100%`) do nothing in a grid, so the form fell into
  the avatar column. The A1 browser test passed because `fill()` works on a
  box that small. The form now spans the row (`grid-column: 1 / -1`), and a
  browser test measures it at 360px and 1280px. Deployed in Sites version 30
  (`sites-v30`) on 2026-10-27.

Open, server:

- [x] **Room creation is unbounded.** Fixed 2026-12-10: `createRoom` now
  enforces `maxRoomsCreatedPerDay = 15` over a 24-hour window inside the atomic
  `INSERT`, alongside `maxOpenRoomsPerHost = 5` (counts surviving rows, so D1
  storage stays bounded; deleting a room frees the allowance).
- [x] **A retried delete can reopen a room.** Fixed 2026-12-10: `lock.ts`
  records whether a delete lock was taken from `open` or `deleting`, and
  `releaseRoomMutation` restores `deleting` instead of reopening a tombstoned
  room.
- [x] **`User-XXXXXX` labels can be copied.** Fixed 2026-12-10: `displayName`
  rejects profile names matching `/^user-[0-9a-f]{6}$/i` or `"사용자"`, falling
  back to the account's own server-keyed HMAC label. (Also extended
  `maskDisplayName` in `app/name-mask.mjs` to mask Han, Hiragana, and Katakana
  names.)
- [ ] **The 500-a-day chat cap counts surviving messages.** Deleting a room
  deletes its messages and frees the sender's daily allowance. Storage stays
  bounded; README's "500 a day" is not strictly true.
- [x] **Extending a closed room revives its invite links.** Fixed 2026-12-10:
  `extendRoom` now updates only live invite links (`expires_at > databaseNow`),
  so already-expired/closed invite links stay 410.
- [ ] Nits (partially fixed 2026-12-10): `categoryIds`/`searchRestaurants`/
  `searchPickups` are now deduplicated, remaining D1 reads in `rooms.ts` and
  `invites.ts` use `withD1ReadRetry`, and `readRoom` reuses the already-resolved
  user. Still open: an empty POST gets 411 instead of 400; `detectReceiptType`
  still recognises JPEG and WebP; `room_invites.expires_at` always equals
  `rooms.closes_at`.

Open, client:

- [x] **A stored invite forces sign-in on every load for an hour.** Fixed
  2026-12-10: `invite-continuation.mjs` tracks `signInPrompted` so an
  unauthenticated user is redirected to `signIn()` at most once per invite;
  returning unauthenticated clears the abandoned invite and notifies once.
- [ ] **Text too small to read.** 100 of 289 `font-size` declarations in
  `globals.css` are under 10px and 41 under 8px (host note 8px, host name
  6.5px, fee label 7px, pool dialog countdown 8px, campus map meta 7–8px).
  They are px, so the browser text-size setting does not scale them.
- [x] **The amount input zooms iOS.** Fixed 2026-12-10: `.amount-editor input`
  is now `16px` at `@media (max-width: 760px)`.
- [x] **The invite panel's expiry goes stale.** Fixed 2026-12-10: `room-hub.tsx`
  uses live `room.closesAt` and hides the capacity caveat once closed.
- [x] **The dialog focus trap leaks.** Fixed 2026-12-10: `useDialogLifecycle`
  captures `Tab`/`Shift+Tab` back into the dialog whenever `activeElement` is
  outside the dialog (e.g. after a clicked button disables itself).
- [ ] **내보내기 has no confirmation**, unlike 방 삭제 and 방 나가기, and the
  removed member cannot rejoin through an invite.
- [ ] **Screen readers miss pool-card state.** The card button's `aria-label`
  replaces its content, so 거절됨, 승인 대기, deadline and progress are not
  announced.
- [x] **A saved amount briefly shows the old value.** Fixed 2026-12-10:
  `saveAmount` applies the returned `{ amount, total }` immediately before
  refreshing.
- [x] **The invite confirmation is unstyled.** Fixed 2026-12-10: added
  `.invite-confirm-modal` padding and button layout in `globals.css`.
- [x] **One failed search or filter refetch replaces the feed with the error
  screen** (`use-feed.ts`). Fixed 2026-12-10: post-bootstrap refetch failures
  show a toast instead of replacing the loaded UI.
- [ ] **Chat history can have a gap.** After 이전 메시지 더 보기 the poll
  stops updating the older-messages cursor, so more than 200 messages
  arriving while the tab is hidden leave a gap that cannot be loaded.
- [x] **Two actions skip the 401 redirect.** Fixed 2026-12-10: `saveOrderInfo`
  and `deleteRoom` in `room-hub.tsx` now call `redirectToSignIn()` on HTTP 401.
  Also added `key={roomHubId}` on `RoomHubModal` in `app/page.tsx`.
- [ ] **The map, map preview and hero count the filtered feed and rooms past
  their deadline.** With 현재 위치만 on, other pickup points show 0; the hero's
  바로 참여하기 can open your own room.
- [ ] Copy and small UI: the host sees 방장이 주문 정보를 업데이트했어요 after
  their own save; "모집이 마감됐어요. 정원이 차면 더 일찍 마감돼요." contradicts
  itself; the extend hint stays after both extensions are used; pool-card
  pins show 대학원 instead of 206; chat times have no date across a 30-day
  room; server messages end in ~습니다 and client ones in ~어요.
- [ ] Structure: `room-hub.tsx` is 739 lines with about 30 `useState` calls
  and eight copies of the same try/catch/finally; the extension count, 15
  minutes, 10-minute grace and 30 days are literals instead of coming from
  `sikgu-rules.mjs`.

Open, repository:

- [ ] **The 2026-10-24 security review is not recorded.** Commits cite F-2,
  F-3, F-5 and F-10, but no file lists the findings or which remain open.
- [ ] **Development-only advisories:** vite 8.2.2 (dev server, fixed in
  8.3.5), zod <4.6.6, and undici through miniflare/wrangler. None reaches the
  production bundle; `npm audit --omit=dev` is clean.
