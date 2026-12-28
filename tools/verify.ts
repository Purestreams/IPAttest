import { isIP } from "node:net";
import { createPublicKey, verify as check, createHash } from "node:crypto";
import {
  accept,
  select,
  ttl,
  params,
  base,
  labels,
  digestOf,
  type Receipt,
  type Mode,
  type PublicKey,
} from "../src/profile.ts";
export type Pins = { keys: PublicKey[] };
export async function capture(
  r: {
    status: number;
    headers: { get: (name: string) => string | null };
    text: () => Promise<string>;
  },
  target: string,
): Promise<Receipt> {
  if (r.status !== 200) throw Error("HTTP " + r.status);
  return {
    target,
    body: await r.text(),
    input: r.headers.get("signature-input") ?? "",
    digest: r.headers.get("content-digest") ?? "",
    signature: r.headers.get("signature") ?? "",
  };
}
export async function verify(
  r: Receipt,
  pins: Pins,
  target: string,
  mode: Mode,
  nonce: string,
  now = Math.floor(Date.now() / 1000),
  requireFresh = false,
) {
  accept(mode, nonce);
  if (r.target !== target || typeof r.body !== "string" || r.body.length > 512)
    throw Error("Invalid receipt");
  const c = JSON.parse(r.body);
  const t = c.timestamp;
  if (c.v !== 1 || !isIP(c.ip) || c.nonce !== nonce || c.mode !== mode)
    throw Error("Incorrect claims");
  if (
    !Number.isSafeInteger(t) ||
    (requireFresh && (t > now + 5 || now >= t + ttl))
  )
    throw Error("Invalid time");
  if ((await digestOf(r.body)) !== r.digest) throw Error("Digest mismatch");
  const parts = r.signature.split(", ");
  const algs = select(mode);
  if (parts.length !== algs.length) throw Error("Signature count");
  const keyIds = Array.from(
    r.input.matchAll(/;keyid="([A-Za-z0-9_-]{43})"/g),
    (m) => m[1],
  );
  if (keyIds.length !== algs.length) throw Error("Invalid key IDs");
  const input = algs
    .map((a, i) => {
      const ed = a === "ed25519";
      const jwk = pins.keys.find(
        (k) =>
          k.kid === keyIds[i] &&
          (ed
            ? k.kty === "OKP" && k.crv === "Ed25519" && k.alg === "Ed25519"
            : k.kty === "AKP" && k.alg === "ML-DSA-44"),
      );
      if (!jwk) throw Error("Missing trusted key");
      const raw = Buffer.from((ed ? jwk.x : jwk.pub)!, "base64url");
      if (raw.length !== (ed ? 32 : 1312)) throw Error("Bad key size");
      // SubjectPublicKeyInfo prefixes for Ed25519 and id-ml-dsa-44.
      const prefix = Buffer.from(
        ed
          ? "302a300506032b6570032100"
          : "30820532300b06096086480165030403110382052100",
        "hex",
      );
      const der = Buffer.concat([prefix, raw]);
      if (createHash("sha256").update(der).digest("base64url") !== jwk.kid)
        throw Error("Key ID mismatch");
      const key = createPublicKey({ key: der, type: "spki", format: "der" });
      const p = params(a, jwk.kid, t, nonce);
      const label = labels[a] + "=";
      const sig = Buffer.from(parts[i].slice(label.length + 1, -1), "base64");
      if (
        parts[i] !== label + ":" + sig.toString("base64") + ":" ||
        sig.length !== (ed ? 64 : 2420) ||
        !check(null, base(target, r.digest, p), key, sig)
      )
        throw Error("Invalid " + a + " signature");
      return label + p;
    })
    .join(", ");
  if (input !== r.input) throw Error("Signature parameters mismatch");
  return c;
}
