import { isIP } from "node:net";
import { networkObservation } from "./observation.ts";
import { parseContext } from "./context.ts";
import { home } from "./home.ts";
import { clientBundle } from "./client-bundle.ts";
import history from "./key-history.json" with { type: "json" };
import { verifyReceipt } from "./web-verify.ts";
import {
  algorithms,
  parse,
  decode,
  b64,
  native,
  select,
  params,
  labels,
  base,
  digestOf,
  type PublicKey,
  type Alg,
} from "./profile.ts";
type Env = {
  IPATTEST_KEYS: string;
  VERIFY_RATE_LIMIT: {
    limit(options: { key: string }): Promise<{ success: boolean }>;
  };
  ATTEST_RATE_LIMIT: {
    limit(options: { key: string }): Promise<{ success: boolean }>;
  };
};
type Key = { jwk: PublicKey; pkcs8: string };
async function loadKeys(secret: string) {
  const bundle: Key[] = JSON.parse(atob(secret));
  const result = new Map<Alg, { key: CryptoKey; jwk: PublicKey }>();
  for (const [i, a] of algorithms.entries()) {
    const { pkcs8, jwk } = bundle[i];
    const key = await crypto.subtle.importKey(
      "pkcs8",
      decode(pkcs8),
      native[a],
      false,
      ["sign"],
    );
    const { kid, kty, alg, x, pub, crv } = jwk;
    result.set(a, { key, jwk: { kid, kty, alg, x, pub, crv } });
  }
  return result;
}
function mergeKeys(current: PublicKey[], origin: string): PublicKey[] {
  const archived = history.issuer === origin ? history.keys : [];
  return Array.from(
    new Map([...archived, ...current].map((k) => [k.kid, k])).values(),
  );
}
let cache: ReturnType<typeof loadKeys> | undefined;
const error = (status: number, msg: string) =>
  new Response(msg, { status, headers: { "cache-control": "no-store" } });
export default {
  async fetch(request: Request, env: Env) {
    const u = new URL(request.url);
    if (u.search || u.hash || u.href !== u.origin + u.pathname)
      return error(400, "Unexpected URL components");
    if (u.pathname === "/verify" && request.method === "POST") {
      if (!env.IPATTEST_KEYS) return error(503, "Keys not provisioned");
      const ip = request.headers.get("cf-connecting-ip");
      if (
        !ip ||
        !isIP(ip) ||
        request.headers.has("cf-worker") ||
        ip === "2a06:98c0:3600::103"
      )
        return error(403, "Direct Cloudflare ingress required");
      if (!(await env.VERIFY_RATE_LIMIT.limit({ key: ip })).success)
        return error(429, "Rate limit exceeded");
      try {
        const reader = request.body?.getReader();
        if (!reader) return error(400, "Missing receipt");
        let size = 0,
          chunks = "";
        const decoder = new TextDecoder();
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 16384) {
            await reader.cancel();
            return error(413, "Receipt too large");
          }
          chunks += decoder.decode(value, { stream: true });
        }
        chunks += decoder.decode();
        const keys = await (cache ??= loadKeys(env.IPATTEST_KEYS));
        const receipt = JSON.parse(chunks);
        const expectedTarget =
          receipt.target === u.origin + "/proof"
            ? u.origin + "/proof"
            : u.origin + "/attest";
        const result = await verifyReceipt(
          receipt,
          mergeKeys(
            Array.from(keys.values(), (k) => k.jwk),
            u.origin,
          ),
          expectedTarget,
        );
        return Response.json(result, {
          headers: { "cache-control": "no-store" },
        });
      } catch {
        return Response.json(
          { error: "Invalid receipt or signature" },
          { status: 400, headers: { "cache-control": "no-store" } },
        );
      }
    }
    if (request.method !== "GET") return error(405, "GET only");
    if (u.pathname === "/client.js")
      return new Response(clientBundle, {
        headers: {
          "content-type": "text/javascript; charset=utf-8",
          "cache-control": "no-cache",
        },
      });
    if (u.pathname === "/")
      return new Response(home, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    const discovery = u.pathname === "/.well-known/jwks.json";
    const proof = u.pathname === "/proof";
    if (!discovery && !proof && u.pathname !== "/attest")
      return error(404, "Unknown endpoint");
    if (!env.IPATTEST_KEYS) return error(503, "Keys not provisioned");
    try {
      if (discovery) {
        const keys = await (cache ??= loadKeys(env.IPATTEST_KEYS));
        return Response.json(
          {
            keys: mergeKeys(
              Array.from(keys.values(), (k) => k.jwk),
              u.origin,
            ),
          },
          { headers: { "cache-control": "public, max-age=60" } },
        );
      }
      const ip = request.headers.get("cf-connecting-ip");
      if (
        !ip ||
        !isIP(ip) ||
        ip === "2a06:98c0:3600::103" ||
        request.headers.has("cf-worker")
      )
        return error(403, "Direct Cloudflare ingress required");
      if (!(await env.ATTEST_RATE_LIMIT.limit({ key: ip })).success)
        return error(429, "Rate limit exceeded");
      let challenge;
      try {
        const header = request.headers.get("accept-signature");
        challenge =
          proof && header === null
            ? {
                mode: "hybrid" as const,
                nonce: b64(crypto.getRandomValues(new Uint8Array(32)).buffer)
                  .replace(/\+/g, "-")
                  .replace(/\//g, "_")
                  .replace(/=+$/, ""),
              }
            : parse(header ?? "");
      } catch {
        return error(400, "Expected IPAttest v1 Accept-Signature");
      }
      let context: string | undefined;
      try {
        context = parseContext(request.headers.get("ipattest-context"));
      } catch {
        return error(400, "Invalid IPAttest-Context");
      }
      const { mode, nonce } = challenge;
      const keys = await (cache ??= loadKeys(env.IPATTEST_KEYS));
      const timestamp = Math.floor(Date.now() / 1000);
      const cf = (request as Request & { cf?: unknown }).cf;
      const body = JSON.stringify({
        v: 1,
        ip,
        timestamp,
        nonce,
        mode,
        ...networkObservation(cf),
        ...(context !== undefined ? { context } : {}),
      });
      if (body.length > 512)
        return error(400, "Context too long for this observation");
      const digest = await digestOf(body);
      const parts = await Promise.all(
        select(mode).map(async (a) => {
          const { key, jwk } = keys.get(a)!;
          const p = params(a, jwk.kid, timestamp, nonce);
          const sig = await crypto.subtle.sign(
            native[a],
            key,
            base(u.href, digest, p),
          );
          return {
            input: labels[a] + "=" + p,
            signature: labels[a] + "=:" + b64(sig) + ":",
          };
        }),
      );
      if (proof)
        return Response.json(
          {
            target: u.href,
            body,
            digest,
            input: parts.map((x) => x.input).join(", "),
            signature: parts.map((x) => x.signature).join(", "),
          },
          { headers: { "cache-control": "private, no-store, no-transform" } },
        );
      return new Response(body, {
        headers: {
          "content-type": "application/json",
          "cache-control": "private, no-store, no-transform",
          "content-digest": digest,
          "signature-input": parts.map((x) => x.input).join(", "),
          signature: parts.map((x) => x.signature).join(", "),
        },
      });
    } catch {
      return error(503, "Signing unavailable");
    }
  },
};
