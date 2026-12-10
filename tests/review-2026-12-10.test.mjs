// Behavioral regression tests for the 2026-12-10 Tier 2 audit and hardening pass.
import test from "node:test";
import assert from "node:assert/strict";
import { createApi, identity, origin } from "./helpers/api-harness.mjs";
import { maskDisplayName } from "../app/name-mask.mjs";
import {
  capturePendingInvite,
  markInviteSignInPrompted,
  resolvePendingInvite,
} from "../app/invite-continuation.mjs";

const host = identity("host@dgist.ac.kr", "김민수");
const alice = identity("alice@dgist.ac.kr", "Alice Park");

function openRoom(api, who = host, overrides = {}) {
  return api.post(who, {
    action: "create_room",
    restaurantId: "sinjeon",
    pickup: "E1",
    apps: ["baemin"],
    capacity: 4,
    minutes: 30,
    ...overrides,
  });
}

async function rawRequest(method, who, { query = "", headers = {}, body } = {}) {
  const route = await import("../app/api/sikgu/route.ts");
  const allHeaders = { ...(who || {}), ...headers };
  let payload;
  if (body !== undefined) {
    payload = typeof body === "string" ? body : JSON.stringify(body);
    allHeaders["content-type"] = "application/json";
    allHeaders["content-length"] = String(Buffer.byteLength(payload));
  }
  const req = new Request(`${origin}/api/sikgu${query}`, { method, headers: allHeaders, body: payload });
  const res = await globalThis.__sikguRequestIdentity.run(who || {}, () => route[method](req));
  const type = res.headers.get("content-type") || "";
  const data = type.includes("json") ? await res.json() : await res.text();
  return { status: res.status, data, headers: res.headers };
}

test("CSRF guard enforces x-sikgu-request, Origin, and Referer fallback across POST, PUT, and DELETE", async () => {
  const api = await createApi();
  const roomId = (await openRoom(api)).data.roomId;

  // Missing x-sikgu-request header is rejected on POST, PUT, and DELETE
  for (const [method, query, body] of [
    ["POST", "", { action: "close_recruitment", roomId }],
    ["PUT", `?action=update_order_info&roomId=${roomId}`, undefined],
    ["DELETE", `?roomId=${roomId}`, undefined],
  ]) {
    const missingHeader = await rawRequest(method, host, {
      query,
      headers: { origin },
      body,
    });
    assert.equal(missingHeader.status, 403, `${method} without x-sikgu-request must be 403`);

    const foreignOrigin = await rawRequest(method, host, {
      query,
      headers: { "x-sikgu-request": "1", origin: "https://evil.example" },
      body,
    });
    assert.equal(foreignOrigin.status, 403, `${method} with foreign Origin must be 403`);

    const foreignReferer = await rawRequest(method, host, {
      query,
      headers: { "x-sikgu-request": "1", referer: "https://evil.example/attack" },
      body,
    });
    assert.equal(foreignReferer.status, 403, `${method} with foreign Referer must be 403`);

    const malformedReferer = await rawRequest(method, host, {
      query,
      headers: { "x-sikgu-request": "1", referer: "not a url" },
      body,
    });
    assert.equal(malformedReferer.status, 403, `${method} with malformed Referer must be 403`);
  }

  // Same-origin Referer fallback succeeds when Origin header is absent
  const refererOk = await rawRequest("POST", host, {
    headers: { "x-sikgu-request": "1", referer: `${origin}/?room=${roomId}` },
    body: { action: "close_recruitment", roomId },
  });
  assert.equal(refererOk.status, 200, "same-origin Referer fallback must pass CSRF check");
});

test("CJK names are masked and profile names cannot spoof server-generated User-XXXXXX labels", async () => {
  assert.equal(maskDisplayName("王小明"), "王*明");
  assert.equal(maskDisplayName("田中"), "田*");
  assert.equal(maskDisplayName("たなか"), "た*か");
  assert.equal(maskDisplayName("タナカ"), "タ*カ");
  assert.equal(maskDisplayName("김철수"), "김*수");
  assert.equal(maskDisplayName("Alex"), "Alex");
  assert.equal(maskDisplayName("Jonathan Smith"), "Jonathan S.");

  const api = await createApi();
  const cjkHost = identity("wang@dgist.ac.kr", "王小明");
  const created = await openRoom(api, cjkHost);
  assert.equal(created.status, 201);
  const feed = await api.get(undefined, "?action=bootstrap");
  assert.equal(feed.data.rooms[0].host, "王*明", "public feed must mask Han host name");

  // Profile name matching User-XXXXXX or 사용자 must be replaced with the account's own HMAC label
  for (const spoofed of ["User-1A2B3C", "user-abcdef", "사용자"]) {
    const spoofer = identity("spoofer@dgist.ac.kr", spoofed);
    const boot = await api.get(spoofer, "?action=bootstrap");
    assert.equal(boot.status, 200);
    assert.match(boot.data.user.displayName, /^User-[0-9A-F]{6}$/);
    assert.notEqual(boot.data.user.displayName, spoofed);
    assert.notEqual(boot.data.user.displayName, spoofed.toUpperCase());
  }
});

test("a retried delete failure keeps status deleting instead of reopening a tombstoned room", async () => {
  const api = await createApi();
  const roomId = (await openRoom(api)).data.roomId;

  // Simulate a room left in 'deleting' with a stale lock after an earlier R2 failure
  api.sql(
    "UPDATE rooms SET status = 'deleting', mutation_token = 'stale', mutation_started_at = ? WHERE id = ?",
    Date.now() - 5 * 60 * 1000,
    roomId,
  );

  const db = globalThis.__sikguEnv.DB;
  const realPrepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    if (sql.includes("SELECT receipt_key") && sql.includes("status = 'deleting'")) {
      return {
        bind: () => ({
          first: async () => { throw new Error("simulated post-lock read failure"); },
        }),
      };
    }
    return realPrepare(sql);
  };
  try {
    const retried = await api.call("DELETE", host, { query: `?roomId=${roomId}` });
    assert.equal(retried.status, 500);
  } finally {
    db.prepare = realPrepare;
  }

  const [row] = api.sql("SELECT status, mutation_token FROM rooms WHERE id = ?", roomId);
  assert.equal(row.status, "deleting", "retried delete must keep deleting status");
  assert.equal(row.mutation_token, null, "lock token must be released so a later retry can run");
  const feed = await api.get(undefined, "?action=bootstrap");
  assert.equal(feed.data.rooms.some((r) => r.id === roomId), false, "tombstoned room stays out of feed");

  // Contrast: a first-attempt delete on an open room failing before R2 still restores 'open'
  const openId = (await openRoom(api)).data.roomId;
  db.prepare = (sql) => {
    if (sql.includes("SELECT receipt_key") && sql.includes("status = 'deleting'")) {
      return {
        bind: () => ({
          first: async () => { throw new Error("simulated pre-R2 read failure"); },
        }),
      };
    }
    return realPrepare(sql);
  };
  try {
    const failed = await api.call("DELETE", host, { query: `?roomId=${openId}` });
    assert.equal(failed.status, 500);
  } finally {
    db.prepare = realPrepare;
  }
  const [openRow] = api.sql("SELECT status, mutation_token FROM rooms WHERE id = ?", openId);
  assert.equal(openRow.status, "open", "pre-R2 failure on an open room restores open status");
  assert.equal(openRow.mutation_token, null);
});

test("room creation is bounded over 24 hours even when rooms are closed early", async () => {
  const api = await createApi();
  for (let i = 0; i < 15; i += 1) {
    const created = await openRoom(api);
    assert.equal(created.status, 201, `room ${i + 1} should succeed`);
    const closed = await api.post(host, { action: "close_recruitment", roomId: created.data.roomId });
    assert.equal(closed.status, 200);
  }
  const sixteenth = await openRoom(api);
  assert.equal(sixteenth.status, 429);
  assert.equal(sixteenth.headers.get("retry-after"), "3600");
  assert.match(sixteenth.data.error, /15개/);
});

test("extending a closed room within grace does not revive previously closed invite links", async () => {
  const api = await createApi();
  const roomId = (await openRoom(api)).data.roomId;
  const oldInvite = await api.post(host, { action: "create_invite", roomId });
  assert.equal(oldInvite.status, 200);

  assert.equal((await api.post(host, { action: "close_recruitment", roomId })).status, 200);
  const expiredCheck = await api.post(alice, {
    action: "accept_invite",
    roomId,
    token: oldInvite.data.token,
  });
  assert.equal(expiredCheck.status, 410);

  // Reopen the room within the 10-minute grace window
  const extended = await api.post(host, { action: "extend_room", roomId });
  assert.equal(extended.status, 200);

  // The closed invite link must remain dead (410), while a newly created invite works
  const stillExpired = await api.post(alice, {
    action: "accept_invite",
    roomId,
    token: oldInvite.data.token,
  });
  assert.equal(stillExpired.status, 410, "extending a closed room must not revive expired invite links");

  const freshInvite = await api.post(host, { action: "create_invite", roomId });
  assert.equal(freshInvite.status, 200);
  assert.equal(freshInvite.data.reused, false);
  const accepted = await api.post(alice, {
    action: "accept_invite",
    roomId,
    token: freshInvite.data.token,
  });
  assert.equal(accepted.status, 200);
});

test("bootstrap deduplicates repeated filter IDs before slicing to 30", async () => {
  const api = await createApi();
  // Create a room for a second valid restaurant and place its ID *after* 35
  // repeats of another restaurant: without deduplication, .slice(0, 30) drops
  // the distinct ID and returns 0 rooms; with deduplication, it is preserved.
  const kyochonId = (await openRoom(api, host, { restaurantId: "kyochon" })).data.roomId;
  const repeatedPlusTarget = [...Array(35).fill("sinjeon"), "kyochon"].join(",");
  const res = await api.get(undefined, `?action=bootstrap&categoryIds=${repeatedPlusTarget}`);
  assert.equal(res.status, 200);
  assert.equal(
    res.data.rooms.some((r) => r.id === kyochonId),
    true,
    "deduplication must preserve distinct valid IDs past 30 duplicate entries",
  );
});

test("pending invite sign-in prompt runs at most once per invite and clears after cancelled sign-in", async () => {
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const token = "b".repeat(48);
  const captured = capturePendingInvite(
    { search: `?room=room_test&invite=${token}`, pathname: "/", hash: "" },
    { replaceState: () => undefined },
    storage,
    1000,
  );
  assert.equal(Boolean(captured.signInPrompted), false);

  markInviteSignInPrompted(storage, captured);
  const reloaded = capturePendingInvite({ search: "", pathname: "/", hash: "" }, {}, storage, 2000);
  assert.equal(reloaded.token, token);
  assert.equal(reloaded.signInPrompted, true, "second unauthenticated load must see signInPrompted=true");

  // Re-clicking an invite URL resets signInPrompted to false
  const fresh = capturePendingInvite(
    { search: `?room=room_test&invite=${token}`, pathname: "/", hash: "" },
    { replaceState: () => undefined },
    storage,
    3000,
  );
  assert.equal(Boolean(fresh.signInPrompted), false);

  // Exercise the real resolvePendingInvite logic directly across all 3 paths
  let signIns = 0;
  let cleared = 0;
  const notices = [];
  const shown = [];
  const actions = {
    clearInvite: () => { cleared += 1; },
    signIn: () => { signIns += 1; },
    notify: (msg, tone) => { notices.push({ msg, tone }); },
    showInvite: (inv) => { shown.push(inv); },
  };

  // 1) First unauthenticated load: prompts sign-in once and marks storage
  const inv1 = { roomId: "room_test", token, createdAt: Date.now() };
  assert.equal(resolvePendingInvite(inv1, false, storage, actions), "sign_in");
  assert.equal(signIns, 1, "first unauthenticated load calls signIn once");
  assert.equal(inv1.signInPrompted, true);
  assert.equal(JSON.parse(storage.getItem("sikgu-pending-invite")).signInPrompted, true);

  // 2) Happy path: user finishes sign-in and returns with user populated -> shows modal
  const invHappy = capturePendingInvite({ search: "", pathname: "/", hash: "" }, {}, storage, Date.now());
  assert.equal(resolvePendingInvite(invHappy, true, storage, actions), "show");
  assert.equal(signIns, 1, "signed-in return must not call signIn again");
  assert.equal(shown.length, 1);
  assert.equal(shown[0].token, token);

  // 3) Cancelled sign-in: user returns unauthenticated with signInPrompted=true -> clears & notifies once
  assert.equal(resolvePendingInvite(invHappy, false, storage, actions), "cleared");
  assert.equal(signIns, 1, "cancelled sign-in must not loop back into signIn");
  assert.equal(cleared, 1);
  assert.equal(storage.getItem("sikgu-pending-invite"), null, "abandoned invite cleared from storage");
  assert.equal(notices.length, 1);
  assert.equal(notices[0].tone, "info");
});
