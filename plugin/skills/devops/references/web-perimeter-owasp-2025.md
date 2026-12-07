# Web Perimeter, OWASP 2025 & HITL Secret Script Hygiene

For assess, design, build and review of reverse proxies, WAFs, ingress headers, CORS/cookies, outbound egress controls, and human-in-the-loop operational shell scripts.

Derived from: ADR 0080 (OWASP Top 10 / HTTP Headers Cheat Sheet perimeter controls, CVE-2025-29927, and 0600 HITL secret script hygiene).

## Decision table

| Situation | Do | Why |
|---|---|---|
| Reverse proxy forwarding requests to Next.js, NestJS or API backends | Explicitly strip or overwrite `x-middleware-subrequest`, `X-Forwarded-For`, `X-Forwarded-Proto`, and `X-Real-IP` at the edge ingress; trust forwarded headers only from pinned proxy hops | Client-supplied internal headers bypass auth middleware (CVE-2025-29927) and spoof IP rate limits |
| Setting browser security headers at ingress | Emit `Strict-Transport-Security` (preload-ready after verifying subdomains), strict `Content-Security-Policy` (nonce/hash over `unsafe-inline`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy` | Cuts XSS blast radius, MIME sniffing and cross-origin leakage without touching app code |
| Authenticated CORS or cookie configuration | Pin exact allowlisted origins (never `*` with `Access-Control-Allow-Credentials: true`); mark session cookies `HttpOnly; Secure; SameSite=Lax` (or `Strict` for admin/custody paths) | Wildcard CORS + credentials exposes authenticated responses; missing flags allow CSRF/XSS theft |
| Outbound server-side HTTP fetches (webhooks, avatars, link previews) | Enforce egress allowlist or DNS-pinned public-IP validation blocking link-local metadata IPv4/IPv6 (`fd00:ec2::254`), RFC1918, loopback, and cross-origin redirect auth leaks | Prevents cloud IMDS credential theft and internal network pivoting via SSRF |
| Writing a human-in-the-loop setup or rotation bash script | Start with `set -euo pipefail` and `umask 077`, prompt secrets via `read -r -s` (never positional args), write temporary secret files with `mktemp` (`0600`) cleaned via `trap 'rm -f ...' EXIT`, and never echo secret values to stdout/stderr/logs | Positional args expose secrets in `ps`; uncleaned temp files leak credentials on disk |

## Checklist

1. Edge proxy strips `x-middleware-subrequest` and overwrites untrusted `X-Forwarded-*` headers before upstream forwarding.
2. Security headers (`HSTS`, `CSP`, `X-Content-Type-Options`, `Referrer-Policy`) and cookie flags (`HttpOnly`, `Secure`, `SameSite`) are verified on live response headers.
3. Authenticated routes reject wildcard CORS with credentials and enforce rate limiting on auth, OTP, webhook and money endpoints.
4. Services making outbound user-supplied requests block cloud metadata endpoints and private networks at egress or DNS-pinned socket level.
5. Operational secret scripts enforce `set -euo pipefail`, `umask 077`, `0600` temp files with `EXIT` trap cleanup, and zero secrets in argv or logs.

## Model mistakes

- Trusting `req.headers["x-forwarded-for"]` directly in application rate-limiters without pinning `trust proxy` hops.
- Enabling `origin: true` (reflecting arbitrary `Origin` headers) alongside `credentials: true` as a "fix" for wildcard CORS.
- Passing API keys or DB passwords as command-line arguments in setup scripts instead of stdin or `0600` files.
- Testing headers only on `/` while ignoring `/api/*` or error (`4xx`/`5xx`) responses.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Perimeter headers | `curl -sSI https://<host>/` (and an authenticated `/api/` endpoint) | live HSTS, CSP, cookie flags, CORS response | inspect reverse-proxy config (`nginx -T` / Traefik labels) |
| TLS configuration | `testssl.sh <host>` or `openssl s_client -connect <host>:443 -servername <host>` | protocol version, cipher suite, certificate expiry | `openssl` expiry check alone |
| HITL shell scripts | `shellcheck -S warning <script.sh>` | quoting, `set -e` hazards, unsafe expansions | `docker run --rm -v "$PWD":/mnt koalaman/shellcheck:<pinned version> <script.sh>` |

## Live sources

- https://owasp.org/Top10/ (OWASP Top 10 web application risks; recheck current edition before citing specific category IDs)
- https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html
- https://nvd.nist.gov/vuln/detail/CVE-2025-29927 (Next.js `x-middleware-subrequest` perimeter strip requirement)
