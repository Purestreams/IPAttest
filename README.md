# IPAttest

**Publicly verifiable, short-lived IP observations.**

English · [简体中文](README.zh-CN.md) · [Live demo](https://ipa.amiya.eu.org/) · [Deploy](#deployment) · [Protocol](#protocol-v1)

<!-- deploy -->
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Purestreams/IPAttest)
<!-- end -->

IPAttest is a TypeScript reference implementation for Cloudflare Workers. It uses [RFC 9421 HTTP Message Signatures](https://www.rfc-editor.org/rfc/rfc9421) to issue a signed receipt for an observed client IP, a server timestamp, and a verifier-provided nonce. Anyone with the independently trusted issuer public keys can verify the receipt offline.

## Why IPAttest?

An IP discovery service can tell you your public address, but a screenshot or a JSON document alone does not prove to a third party that the service issued it. IPAttest binds the observation to a digital signature and a fresh challenge, so a verifier can check its origin and integrity without contacting the issuer.

One potential application is privacy-preserving access to academic resources. A future system could combine an IP attestation with a zero-knowledge proof to show that an address belongs to an eligible campus network without revealing the exact address to a publisher. **IPAttest issues the signed receipt; zero-knowledge proof generation and verification are not implemented.**

> **Trust and privacy:** A self-hosted Worker operator can sign false observations. Verifiers must trust the issuer and independently authenticate its public keys. A receipt does not establish IP ownership, identity, exclusive control, continued access, or Cloudflare endorsement. It contains the IP address in plaintext and is not itself a zero-knowledge proof. Proxies and NAT affect the observed address. This reference implementation has not been security audited.

| Mode | Signatures required |
| --- | --- |
| `classic` | Ed25519 |
| `quantum` | ML-DSA-44 |
| `hybrid` | Both Ed25519 and ML-DSA-44 |

The signed receipt has a 60-second freshness window. Historical signatures remain verifiable by default. For current access, require freshness and generate and atomically consume a fresh nonce to prevent replay.

The Worker homepage displays a receipt, exports and imports proof bundles, and verifies signatures locally in the browser. The demo verifies against this site’s published keys and issuer origin by default; it does not trust keys supplied in an imported bundle. This demonstrates verification by the site, not independently authenticated issuer keys. The receipt is not sent to the server for browser verification. Load the page and verifier while online; once loaded, verification of an imported bundle requires no network request.

## Try the live demo

**Endpoint:** [ipa.amiya.eu.org](https://ipa.amiya.eu.org/) · **Public keys:** [JWKS](https://ipa.amiya.eu.org/.well-known/jwks.json)

To print a complete hybrid signed JSON receipt directly:

```sh
curl -fsS https://ipa.amiya.eu.org/proof
wget -qO- https://ipa.amiya.eu.org/proof
```

`/proof` signs its actual request URL and generates a random nonce when no `Accept-Signature` header is supplied. It shares the `/attest` rate limit; the homepage requests both endpoints on load. The server-generated nonce is not an independently generated verifier challenge. For freshness-sensitive access decisions, send a verifier-generated nonce in `Accept-Signature` and enforce single use. To verify a saved `/proof` receipt with the CLI, pass the full `/proof` URL as the issuer argument. The homepage accepts raw receipts and proof bundles; bundle downloads include the receipt's Unix timestamp in the filename.

To bind optional user-provided text or an identifier into the signed body, send `IPAttest-Context` as unpadded base64url-encoded UTF-8. The decoded text must be 1–64 bytes and contain no control characters. If JSON escaping and other fields would exceed the 512-character body limit, the request is rejected with HTTP 400; shorten the text. For example, with Node.js installed:

```sh
CONTEXT=$(node -e 'process.stdout.write(Buffer.from("my-project-123", "utf8").toString("base64url"))')
curl -fsS -H "IPAttest-Context: $CONTEXT" https://ipa.amiya.eu.org/proof
```

The signed `context` is provided by the requester, publicly visible in the receipt, and is not validated as an identity, proof of ownership, or complete trust chain. A verifier must compare it with the expected value separately. If no header is supplied, the field is omitted; existing receipts remain valid. The homepage encodes the optional text automatically.

From the project root, with Node.js 24.7 or newer:

```sh
npm ci
URL=https://ipa.amiya.eu.org
curl -fsS "$URL/.well-known/jwks.json" > pins.json
N=$(node tools/cli.ts nonce)
node tools/cli.ts request "$URL" hybrid "$N" > receipt.json
node tools/cli.ts verify "$URL" hybrid "$N" pins.json receipt.json
```

The last command outputs the verified claims. `receipt.json` contains the original response body (`body`), digest (`digest`), signature parameters (`input`), and signatures (`signature`). Verification checks the digest, both signatures in `hybrid` mode, the expected URL, nonce, and mode. Add `--fresh` to enforce the 60-second validity window. Use the same mode and nonce for the request and verification.

The downloaded JWKS is for demonstration only: in production, independently authenticate and pin the issuer's keys. Protect receipts because they contain plaintext IP addresses.

### Inspect an HTTP response

To see the headers and body for `classic` mode:

```sh
N=$(node tools/cli.ts nonce)
curl -fsS -i \
  -H "$(node tools/cli.ts header - classic "$N")" \
  "$URL/attest"
```

A recorded HTTP 200 response included these headers:

```http
content-digest: sha-256=:dKkjwL7TRMdqpE89kh2H3REsQqvOtbnkIj1bhtViipg=:
signature-input: ed=("@status" "content-digest" "@target-uri";req);created=1798098835;expires=1798098895;nonce="OEcG1jHQMx9aH-Iqxv-n9qKzNoUpefR4VqP7qXyhqUs";keyid="eNsI5Y-cwdnlTNmQ7J5iWWuMPrk5uw3-5lXar7b99wI";alg="ed25519";tag="ipattest-v1"
signature: ed=:GmAWdXuVeyrRPUJ1qa9TC8X2KYgh/3fgfpG4SMoVd9YSHSPEp5B7XU1Mf6UIlVCN4UGaIkjlZJ9cPmGJp/etCA==:
```

Its body, formatted for display:

```json
{
  "v": 1,
  "ip": "192.9.226.203",
  "timestamp": 1798098835,
  "nonce": "OEcG1jHQMx9aH-Iqxv-n9qKzNoUpefR4VqP7qXyhqUs",
  "mode": "classic"
}
```

The IP is the source observed at that time. The recorded response is outside its freshness window. The pretty-printed JSON is not the original byte sequence: always preserve the original body when checking its digest and signatures.

### Hybrid signatures and body verification

`hybrid` signs the same response with Ed25519 and ML-DSA-44. Both signatures must verify. Run the live `hybrid` commands above to obtain a fresh receipt and its verified body.

<details>
<summary>Show a recorded hybrid response and its complete signatures</summary>

This historical response is outside its freshness window and is included for inspection.

```http
content-digest: sha-256=:ac1Q93u05IkQWaVk+n1nFbAxzQSeVtw56SSFnwZqC14=:
signature-input: ed=("@status" "content-digest" "@target-uri";req);created=1798098932;expires=1798098992;nonce="B5IEsZqJnAXwK9Cwmr7yxIdt0r2RI56UvvW_LjJaZJU";keyid="eNsI5Y-cwdnlTNmQ7J5iWWuMPrk5uw3-5lXar7b99wI";alg="ed25519";tag="ipattest-v1", pq=("@status" "content-digest" "@target-uri";req);created=1798098932;expires=1798098992;nonce="B5IEsZqJnAXwK9Cwmr7yxIdt0r2RI56UvvW_LjJaZJU";keyid="_5fq1Jnw_OVhT2uZynP5oO0g16n9cT_Uu3tLVcXkXQ0";alg="ml-dsa-44";tag="ipattest-v1"
signature: ed=:qhKvt2+mCcqUfOI8hIOFPwR1PXw+uP9AtGp9LnAVxp+wmiam7JieKGB8kjYLuJP8lJcdc2DU5/xc5T/tYxoVCQ==:, pq=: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:
```

Body formatted for display:

```json
{
  "v": 1,
  "ip": "192.9.226.203",
  "timestamp": 1798098932,
  "nonce": "B5IEsZqJnAXwK9Cwmr7yxIdt0r2RI56UvvW_LjJaZJU",
  "mode": "hybrid"
}
```

</details>

To verify a fresh receipt, the supplied CLI checks the original body's SHA-256 digest, both signatures against pinned public keys, the target URL, signature parameters, nonce, and mode. Add `--fresh` to check the validity period. Successful output is the verified body.

#### Change the body

The following changes the IP and recomputes the digest while retaining the original signatures. Run the `hybrid` request and verification commands again first if you ran the `classic` example, because it changes `N`. Run this within the receipt's 60-second lifetime:

```sh
node -e 'const fs = require("node:fs"), crypto = require("node:crypto"); const r = JSON.parse(fs.readFileSync("receipt.json", "utf8")); const body = JSON.parse(r.body); body.ip = body.ip === "192.0.2.1" ? "192.0.2.2" : "192.0.2.1"; r.body = JSON.stringify(body); r.digest = "sha-256=:" + crypto.createHash("sha256").update(r.body).digest("base64") + ":"; fs.writeFileSync("receipt-tampered.json", JSON.stringify(r));'
node tools/cli.ts verify "$URL" hybrid "$N" pins.json receipt-tampered.json
```

The final command should fail with `Invalid ed25519 signature`: recalculating the digest cannot make the altered body match the original signature.

#### Change the ML-DSA-44 signature

Using a fresh `receipt.json` and its corresponding `URL`, `N`, and `pins.json`, modify only the `pq` signature:

```sh
node -e 'const fs = require("node:fs"); const r = JSON.parse(fs.readFileSync("receipt.json", "utf8")); const changed = r.signature.replace(/(pq=:)([A-Za-z0-9+/])/, (_, prefix, c) => prefix + (c === "A" ? "B" : "A")); if (changed === r.signature) throw Error("ML-DSA-44 signature not found"); r.signature = changed; fs.writeFileSync("receipt-bad-signature.json", JSON.stringify(r));'
node tools/cli.ts verify "$URL" hybrid "$N" pins.json receipt-bad-signature.json
```

The final command should fail with `Invalid ml-dsa-44 signature`, even though the Ed25519 signature is unchanged.

#### Change the Ed25519 signature

Using a fresh receipt and its corresponding variables, modify only the `ed` signature:

```sh
node -e 'const fs = require("node:fs"); const r = JSON.parse(fs.readFileSync("receipt.json", "utf8")); const changed = r.signature.replace(/(ed=:)([A-Za-z0-9+/])/, (_, prefix, c) => prefix + (c === "A" ? "B" : "A")); if (changed === r.signature) throw Error("Ed25519 signature not found"); r.signature = changed; fs.writeFileSync("receipt-bad-ed-signature.json", JSON.stringify(r));'
node tools/cli.ts verify "$URL" hybrid "$N" pins.json receipt-bad-ed-signature.json
```

The final command should fail with `Invalid ed25519 signature`, even though the ML-DSA-44 signature is unchanged. Never use these altered receipts for real verification.

## Deployment

Requirements: Node.js 24.7+ and a Cloudflare account. Check the Worker name in `wrangler.jsonc` before deploying; deploying with the default name `ipattest` updates a Worker with that name.

- **Deploy button:** Use the button above, then provision the `IPATTEST_KEYS` secret as described below. The default build command is `npx wrangler deploy`. If the deployment page does not prompt for the secret, add it in the Worker settings and redeploy. Without it, the attestation endpoint returns 503.
- **Command line:** On Windows, run `deploy.cmd`. On Linux or macOS, run `sh deploy.sh` from the project root. The script runs `npm ci` and `npm run deploy`. Follow Wrangler's browser login prompts, or run `npx wrangler login` first.
- **Existing deployments:** Back up and restore the original `.dev.vars` before updating from another directory. Replacing the keys changes the signing identity. Never upload `.dev.vars`, private keys, backups, or debug logs.

Review bindings, domain, rate limiting, and logging policies before going public. Do not allow untrusted contributors to modify production code or deployment configuration.

### Generate `IPATTEST_KEYS`

Run in the project root:

```sh
npm run keygen
node -e "console.log(require('node:fs').readFileSync('.dev.vars', 'utf8').trim().slice('IPATTEST_KEYS='.length))"
```

The first command creates `.dev.vars` containing private keys. Copy the complete value printed by the second command into the Cloudflare `IPATTEST_KEYS` secret. Keep the file and output private and back them up securely. Key generation refuses to overwrite an existing `.dev.vars`; keep the original keys when updating an existing instance.

### Rate limiting

The Worker uses a Cloudflare Rate Limiting binding for `/attest`: **5 requests per source IP per 60 seconds** by default. Requests over the threshold return HTTP 429. The check happens before signing, and malformed signature challenges also consume the allowance. The public JWKS endpoint is not subject to this limit. The `/verify` endpoint has a separate default limit of 30 requests per IP per 60 seconds.

Adjust `limit` and `period` under `ATTEST_RATE_LIMIT` in `wrangler.jsonc`, then redeploy. Cloudflare supports periods of 10 or 60 seconds. Use a distinct `namespace_id` for other bindings in the account unless they should share counters. Limits are approximate and counted separately by Cloudflare location; users sharing an IP share an allowance. Consider additional WAF rules for your deployment. See [Cloudflare's rate-limiting documentation](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).

### Preserve historical public keys

The public archive `src/key-history.json` is scoped to its `issuer`; the deployed instance publishes the archived keys alongside its current keys. Before rotating or replacing `IPATTEST_KEYS`, independently authenticate the issuer and archive its current public keys:

```sh
npm run archive-keys -- https://ipa.amiya.eu.org
```

Review, commit and deploy the updated archive **before** rotating keys, then repeat for each future rotation. This stores public keys only, not the signing secret. Preserve trusted historical key IDs separately; a key supplied inside a proof bundle or fetched from the issuer is not automatically trusted. Forks and other deployments must configure their own issuer and archive; the included archive is published only for its matching origin. The current web and CLI verifiers select retained keys by the signed key ID.

## Local development

After modifying `src/browser-verify.ts`, run `npm run build:client` and commit the regenerated `src/client-bundle.ts`.

```sh
npm ci
npm test
npm run bench
npm run dry
npm run dev
```

`npm run dev` starts Miniflare on a random local port with temporary keys and the default rate limit. The benchmark temporarily raises the local limit to complete its samples. In another terminal, replace `PORT` with the displayed port:

```sh
URL=http://127.0.0.1:PORT
curl -fsS "$URL/.well-known/jwks.json" > pins.json
N=$(node tools/cli.ts nonce)
MODE=hybrid
node tools/cli.ts request "$URL" "$MODE" "$N" > receipt.json
node tools/cli.ts verify "$URL" "$MODE" "$N" pins.json receipt.json
```

Use HTTPS in production. Offline verification does not remember used nonces; the application must atomically consume challenges and enforce their expiration.

## Protocol v1

New receipts also include `asn`, `asOrganization`, `country`, and `colo` from Cloudflare request metadata. Unavailable or invalid values are `null`; older v1 receipts without these fields remain valid. Country is an IP-based estimate, and `colo` identifies the Cloudflare data center, not the user's location. The fields are part of the signed body. No separate geolocation API request is made; ordinary Workers request and CPU limits and the configured endpoint limits still apply. See [Cloudflare request metadata](https://developers.cloudflare.com/workers/runtime-apis/request/) and [Workers limits](https://developers.cloudflare.com/workers/platform/limits/).

* GET /attest without query parameters. The required Accept-Signature field uses the strict canonical subset generated by src/profile.ts. Use 22–86 unpadded base64url characters from at least 128 bits of fresh randomness. Missing or unsupported input returns 400. No silent policy fallback.
* Classic requires Ed25519. Quantum requires pure ML-DSA-44 with empty context. Hybrid requires both over the same exact body, challenge, target and time. The signed JSON mode prevents accepting one policy as another. The verifier checks the original body string and the exact canonical headers. Generic RFC 9421 implementations may allow other representations.
* RFC 9421 components are @status, content-digest and @target-uri;req. Recompute the RFC 9530 SHA-256 digest. Created is the server Unix timestamp, expires is 60 seconds later and tag is ipattest-v1. With `--fresh`, allow up to five seconds of future clock skew. The CLI expects a 200 response and signs no other status. One key per algorithm. Key IDs are base64url SHA-256 fingerprints of DER SubjectPublicKeyInfo. JWKS uses OKP and AKP.
* GET /.well-known/jwks.json publishes public keys. Pin them independently. Key rotation requires an authenticated update and retaining the previous pins for unexpired receipts. The sample verifier uses a single pinned key set.
* Deploy only on a trusted Cloudflare ingress. CF-Connecting-IP is the observed address. X-Forwarded-For is ignored. The Worker rejects CF-Worker and the documented cross-zone sentinel as best-effort checks. Avoid same-zone subrequests, untrusted routes and Pseudo IPv4 overwrite. These checks cannot establish a direct end-user connection. Test real ingress separately. Local runs may return loopback addresses.
* The operator can sign false observations. A signature does not establish IP ownership, user identity, non-transferability, geographic location, continued access or Cloudflare endorsement. Proxies and NAT affect the observed address. An observer can correlate challenge values and timestamps. The application uses no IP database and does not log requests. Platform and upstream logging policies are separate. This reference implementation has not received a security audit.

## Measurements

See [BENCHMARK.md](BENCHMARK.md) and [bench.json](bench.json). Run the benchmark with Node 24 and the locked dependencies. No Cloudflare account is required.

## References

[HTTP Message Signatures](https://www.rfc-editor.org/rfc/rfc9421) · [Digest Fields](https://www.rfc-editor.org/rfc/rfc9530) · [ML-DSA HTTP signatures](https://c2sp.org/httpsig-pq@v1.0.1) · [Workers Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/) · [Deploy buttons](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

Apache-2.0
