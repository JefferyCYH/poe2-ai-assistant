# PoE2 Mechanics Cookbook Web Service (`@pob4agents/pob2-cookbook`)

Lightweight, standalone HTTP service for **Path of Exile 2** empirical mechanics browsing and no-login community submissions.

Completely isolated from `@pob4agents/pob2-mcp` (zero LuaJIT workers, zero OAuth, zero shared state directories, zero third-party browser scripts or CAPTCHA CDNs).

## Architecture & Security Highlights

- **Public Bilingual Browser (`GET /`, `GET /api/entries`)**:
  - Loads Markdown entries directly from `POB2_COOKBOOK_ENTRIES_DIR` (default `poe2/cookbook/entries/`), validates frontmatter against `@pob4agents/schema` `CookbookEntryFrontmatterSchema`, and renders entry notes with a strictly XSS-safe Markdown renderer (all HTML entities escaped, only `http://` and `https://` links permitted).
  - Defaults to Chinese (`?lang=zh`) and switches cleanly to English (`?lang=en`), with keyword search (`?q=`) and category / severity / patch / status filtering working both server-side (no JS required) and client-side via self-hosted `/assets/app.js`.
- **No-Login Submission Window (`GET /submit`, `POST /api/submissions`)**:
  - Accepts both `application/json` and `application/x-www-form-urlencoded` (progressive HTML receipt fallback when JavaScript is disabled).
  - **Four-layer anti-flood defense** (complementary to a fronting Anubis PoW proxy):
    1. **16 KB streaming body cap**: Rejects oversized payloads immediately with `413 Payload Too Large` without buffering unbounded data.
    2. **Honeypot + HMAC-SHA256 signed one-time form tokens**: `GET /submit` embeds a server-signed token (`iat` + random 96-bit `nonce`, verified with `crypto.timingSafeEqual`). Rejects missing/tampered/expired/replayed tokens and submissions faster than `POB2_COOKBOOK_MIN_FILL_MS` (default `3000` ms).
    3. **Bounded-memory sliding-window rate limits**: Coarse pre-validation POST attempt caps (per-IP hourly `<= 30/h`, global hourly `<= 120/h` checked before reading bodies or validating tokens/fields) plus accepted-submission caps (per-IP hourly `<= 5/h`, per-IP daily `<= 15/day`, global hourly `<= 30/h`), returning `429 Too Many Requests` with `Retry-After`. The HTTP server also bounds concurrent TCP sockets via `POB2_COOKBOOK_MAX_CONNECTIONS` (default `64`).
    4. **Prompt/HTML injection guardrails + loopback-only proxy trust**: Validates fields with strict Zod schemas + `@pob4agents/core` `scanCookbookInjection`. `CF-Connecting-IP` is honored **only** when `POB2_COOKBOOK_TRUST_CF_PROXY=1` **and** the TCP peer is loopback (`127.0.0.1`, `::1`, or `::ffff:127.0.0.1`).
- **Fail-Safe Persistence & Least-Privilege Review Bridge**:
  - Every accepted submission is first appended durably (`open` + `writeFile` + `datasync`) to `<POB2_COOKBOOK_DATA_DIR>/submissions.jsonl` (`0700` dir, `0600` file) with a readable ID (`CB-YYYYMMDD-<8hex>`). Unreviewed submissions never touch `poe2/cookbook/entries/` or appear on `GET /`.
  - When `POB2_COOKBOOK_GITHUB_TOKEN` (fine-grained PAT with `Issues: Read & Write` on a single repository) is configured, the service creates a `cookbook-submission` GitHub Issue with sanitized Markdown (`@mentions`, `#123` cross-references, triple backticks, and HTML angle brackets neutralized). If the PAT is unset or GitHub API fails/times out, the local queue record stays intact with unified status `queued_local` (`bridgeState`: `"disabled"` or `"fallback"`) and the endpoint returns `202 Accepted` without leaking credentials.
- **Strict Security Headers (every response)**:
  - `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; connect-src 'self'`
  - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`.

## Routes

| Method & Path | Purpose |
| --- | --- |
| `GET /healthz` | Liveness, loaded entry counts, `trustCfProxy`, and `loopbackFallbackCount` JSON (`Cache-Control: no-store`) |
| `GET /` | Bilingual public cookbook browser (`?lang=zh\|en`, `?q=`, `?category=`, `?severity=`, `?patch=`, `?status=`) |
| `GET /api/entries` | Read-only filtered JSON catalog (`Cache-Control: public, max-age=60`) |
| `GET /submit` | No-login bilingual submission form with signed `_form_token` (`Cache-Control: no-store`) |
| `POST /api/submissions` | Anti-flood validated submission intake (JSON or form-urlencoded) |
| `GET /assets/app.js` | Self-hosted progressive-enhancement script |

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `POB2_COOKBOOK_HOST` | `127.0.0.1` | Bind host (keep loopback behind Anubis / tunnel) |
| `POB2_COOKBOOK_PORT` | `38421` | Bind port |
| `POB2_COOKBOOK_ENTRIES_DIR` | auto (`poe2/cookbook/entries`) | Read-only Markdown entries directory |
| `POB2_COOKBOOK_DATA_DIR` | OS state/temp dir | Writable state directory for `submissions.jsonl` (`/var/lib/pob2-cookbook` in production) |
| `POB2_COOKBOOK_TRUST_CF_PROXY` | `0` | Set `1`/`true` to trust valid `CF-Connecting-IP` **only** from loopback TCP peers |
| `POB2_COOKBOOK_FORM_SECRET` | random 32B per process | Optional >= 16-byte UTF-8 HMAC-SHA256 secret for form tokens |
| `POB2_COOKBOOK_MIN_FILL_MS` | `3000` | Anti-bot minimum fill delay (ms) between `GET /submit` and `POST /api/submissions` |
| `POB2_COOKBOOK_TOKEN_TTL_MS` | `7200000` | Maximum form token validity window (ms, default 2 hours) |
| `POB2_COOKBOOK_IP_HOURLY_LIMIT` | `5` | Per-IP sliding hourly accepted-submission cap |
| `POB2_COOKBOOK_IP_DAILY_LIMIT` | `15` | Per-IP sliding daily accepted-submission cap |
| `POB2_COOKBOOK_GLOBAL_HOURLY_LIMIT` | `30` | Site-wide hourly accepted-submission circuit breaker |
| `POB2_COOKBOOK_POST_IP_HOURLY_LIMIT` | `30` | Pre-validation per-IP hourly `POST /api/submissions` attempt cap |
| `POB2_COOKBOOK_POST_GLOBAL_HOURLY_LIMIT` | `120` | Pre-validation site-wide hourly `POST /api/submissions` attempt cap |
| `POB2_COOKBOOK_MAX_CONNECTIONS` | `64` | Node `http.Server.maxConnections` cap to protect `MemoryMax=160M` |
| `POB2_COOKBOOK_GITHUB_TOKEN` | *(unset = local-only)* | Optional fine-grained GitHub PAT (`Issues: Read & Write` on single repo) |
| `POB2_COOKBOOK_GITHUB_REPO` | `exilemoulei/pob4agents` | Target `owner/repo` for review Issues |
| `POB2_COOKBOOK_EXPOSE_ISSUE_URL` | `1` | Set `0`/`false` to return submission ID only without exposing the public GitHub Issue URL |
| `POB2_COOKBOOK_DEFAULT_PATCH` | `1.0.0` | Default selected patch option in the submission form |

## Production Deployment (`pob2-cookbook.service` + `anubis-cookbook.service`)

Recommended VPS topology (process- and memory-isolated from `pob2-mcp.service`):

```text
Cloudflare Named Tunnel (cookbook.example.com)
  -> anubis-cookbook.service (127.0.0.1:38422, PoW challenge ONLY on /submit & /api/submissions; GET / passes through)
  -> pob2-cookbook.service   (127.0.0.1:38421, User=pob2cookbook, MemoryMax=160M)
```

1. Build on Node.js `>= 26` LTS:
   ```bash
   cd poe2
   pnpm install --frozen-lockfile
   pnpm typecheck
   ```
2. Create dedicated low-privilege user `pob2cookbook` and `/etc/pob2-cookbook/env` (`chmod 600`):
   ```ini
   POB2_COOKBOOK_HOST=127.0.0.1
   POB2_COOKBOOK_PORT=38421
   POB2_COOKBOOK_ENTRIES_DIR=/opt/pob2-cookbook/poe2/cookbook/entries
   POB2_COOKBOOK_DATA_DIR=/var/lib/pob2-cookbook
   POB2_COOKBOOK_TRUST_CF_PROXY=1
   POB2_COOKBOOK_FORM_SECRET=<32-byte-random-secret>
   POB2_COOKBOOK_GITHUB_TOKEN=<fine-grained-issues-only-pat>
   POB2_COOKBOOK_GITHUB_REPO=exilemoulei/pob4agents
   ```
3. Install the systemd unit from [deploy/pob2-cookbook.service.example](deploy/pob2-cookbook.service.example):
   ```bash
   sudo cp deploy/pob2-cookbook.service.example /etc/systemd/system/pob2-cookbook.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now pob2-cookbook
   ```
4. Configure `anubis-cookbook.service` to listen on `127.0.0.1:38422`, forward to `http://127.0.0.1:38421`, preserve `CF-Connecting-IP`, and apply PoW challenges selectively to `/submit` and `/api/submissions` while allowing `GET /`, `GET /api/entries`, `GET /assets/app.js`, and `GET /healthz` directly.
5. Verify:
   ```bash
   curl -fsS http://127.0.0.1:38421/healthz
   ```

## Operator Notes

- **Pre-create the `cookbook-submission` label**: Before enabling `POB2_COOKBOOK_GITHUB_TOKEN`, create the `cookbook-submission` label in the target GitHub repository (`POB2_COOKBOOK_GITHUB_REPO`) and ensure the fine-grained PAT has `Issues: Read & Write` permission; otherwise GitHub returns `422 Unprocessable Entity` and submissions degrade to `queued_local` (`bridgeState: "fallback"`).
- **`minFillMs` vs `tokenTtlMs`**: `POB2_COOKBOOK_MIN_FILL_MS` (default `3000` ms) is the minimum anti-bot human fill time after loading `GET /submit` (too-fast posts return `429`), whereas `POB2_COOKBOOK_TOKEN_TTL_MS` (default `7200000` ms / 2 hours) is the maximum lifetime before a loaded form token expires (`400 TOKEN_EXPIRED`).
- **Rotate or archive `submissions.jsonl`**: The append-only queue file in `POB2_COOKBOOK_DATA_DIR` grows monotonically; configure `logrotate` (with `copytruncate` or periodic service-safe archival) to keep disk usage bounded.
- **Monitor `loopbackFallbackCount` in `/healthz`**: When `POB2_COOKBOOK_TRUST_CF_PROXY=1`, any non-`/healthz` request arriving over loopback without a valid `CF-Connecting-IP` increments `loopbackFallbackCount` so operators can spot proxy misconfiguration immediately.
