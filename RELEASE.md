# SIKGU releases

Checklist for releasing commits on `main` to Cloudflare/Sites (see [RUNBOOK.md](RUNBOOK.md) for operations and rollback).

**Current production release:** Sites version `30`, tag `sites-v30` (`a8ab12f`, Sites release merge `853607a`), deployed 2026-10-27.

## Release checklist

Confirm what changed since the last tag (`git log --oneline sites-v<N-1>..main` and `git diff --name-only sites-v<N-1> main -- drizzle/*.sql`). Keep migrations backward-compatible with the live version.

### A. Preconditions
- `main` CI is green (including Playwright) for the target commit (`git ls-remote https://github.com/Mgzhnn/sikgu.git refs/heads/main`).
- Note the current live Sites version as the rollback target and verify Codex is signed into the owning UG Sites account (otherwise Sites reports "project not found").

### B. Clean build verification
Outside `~/projects/sikgu`, detach-checkout the exact `main` commit (`<commit>`) and verify:
```bash
git clone https://github.com/Mgzhnn/sikgu.git sikgu-release && cd sikgu-release
git checkout --detach <commit>
npm ci && npm test && npm run lint && npm audit --omit=dev --audit-level=high
npm audit --json   # inspect & record any development-only advisories explicitly
ls dist/.openai/hosting.json dist/.openai/drizzle/*.sql
```
(Use CI's Playwright result instead of running `npm run test:browser` on shared hosts where port 3000 binds localhost.)

### C. Sites release merge & deploy
Sites retains its own git `main` pointing at the previous release merge (distinct from rewritten GitHub commits) and rejects non-fast-forward commits (`Commit ... is not the current HEAD of appgprj_...@main`). When automating via Codex from a shell, use `~/.local/bin/codex exec -s danger-full-access "<prompt>" < /dev/null` (`workspace-write` blocks `.git`/network) and never persist source credentials to git config, files, or logs:
```bash
git fetch <Sites source URL> +main:refs/sites/head
git diff sites-v<N-1> refs/sites/head   # must be empty
git merge -s ours --no-ff --allow-unrelated-histories refs/sites/head -m "Release merge for Sites version <N>"
git diff <commit> HEAD                 # must be empty; NEVER push this merge to GitHub
```
Push the release merge fast-forward (no force) to Sites `main`, save a new Sites version, deploy **that explicit version**, and check all tables observable in the Sites tables view (note: Sites tools cannot execute arbitrary SQL like `sqlite_master` directly, so new indexes remain unverified unless browser SQL access is available — record what was and was not observed). Never delete the `app_keys` row.

### D. Post-deploy verification
1. `curl -si "https://sikgu-dgist.ugrp44group.chatgpt.site/api/sikgu?action=health"` -> `200 {"ok":true,"database":"ok","storage":"ok"}` (wait 30 s per cache TTL on retry).
2. `npm run probe -- https://sikgu-dgist.ugrp44group.chatgpt.site` -> `"summary":"PASS"` (3/3). Request all alternate origins (preview URLs, `workers.dev`, custom domains) and probe each; if the platform does not expose them, record `"could not verify"` (never mark unverified origins as passed).
3. Two-account smoke test (create, join, approve, chat, receipt upload/read, room deletion; separately verify whether R2 `receipts/<roomId>/` cleanup was observable or unchecked) and inspect Sites logs ~10 min post-deploy for `"level":"error"` and `retention_sweep` health. Roll back immediately via [RUNBOOK.md](RUNBOOK.md) if health, auth, or smoke checks fail.

### E. Tag & cleanup
Tag the **GitHub A1 commit `<commit>`** (never the Sites release merge!), push the tag, update `README.md` / `RUNBOOK.md` / the release log below, and delete `sikgu-release`:
```bash
git tag -a sites-v<N> <commit> -m "Sites version <N>, deployed <YYYY-MM-DD>"
git push origin sites-v<N>
```

## Tag & release log

| Version | Tag | GitHub Commit | Sites Merge | Date | Notes & Open Verification Caveats |
| --- | --- | --- | --- | --- | --- |
| v30 | `sites-v30` | `a8ab12f` | `853607a` | 2026-10-27 | HSTS & canonical `og:url` metadata, `.amount-editor` width fix, health & probe 3/3 pass, 0 error logs + 3 `retention_sweep` events (`appgver_d9f96357…`). **Open/unverified:** D3 alternate origins could not be enumerated; D4 R2 object deletion not separately inspected. |
| v29 | `sites-v29` | `db0861a` | `5ca240d` | 2026-10-24 | Migrations `0007`–`0009` (`app_keys` & `join_requests` tables visible), Next.js 16.4.3 / Sharp updates, HMAC `User-XXXXXX` masking & chat/invite limits (`appgver_28999db1…`). **Open/unverified:** C5 3 new indexes not directly observable without SQL; D3 alternate origins & R2 object cleanup unchecked; D5 logs not run. |
| v28 | `sites-v28` | `674d757` | `e42a53c` | 2026-10-06 | Migration `0006` (`room_members.amount`, `rooms.extensions`), completion hardening. |
| v26 | `sites-v26` | `1ea9eae` | — | 2026-10-05 | Migrations `0004`–`0005` (`room_blocks`, history indexes), Next.js 16.3.8 upgrade. |
