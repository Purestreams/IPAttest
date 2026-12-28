import { isIP } from "node:net";
import {
  accept,
  base,
  b64,
  decode,
  digestOf,
  labels,
  native,
  params,
  select,
  ttl,
  type Mode,
  type PublicKey,
  type Receipt,
} from "./profile.ts";

export async function verifyReceipt(
  r: Receipt,
  keys: PublicKey[],
  target: string,
) {
  if (r.target !== target || typeof r.body !== "string" || r.body.length > 512)
    throw Error("Invalid target or body");
  const c = JSON.parse(r.body);
  if (c.v !== 1 || !isIP(c.ip) || !Number.isSafeInteger(c.timestamp))
    throw Error("Invalid claims");
  const mode = c.mode as Mode;
  accept(mode, c.nonce);
  if ((await digestOf(r.body)) !== r.digest)
    throw Error("Body digest does not match");
  const algs = select(mode),
    parts = r.signature.split(", ");
  if (parts.length !== algs.length) throw Error("Incorrect signature count");
  const keyIds = Array.from(
    r.input.matchAll(/;keyid="([A-Za-z0-9_-]{43})"/g),
    (m) => m[1],
  );
  if (keyIds.length !== algs.length) throw Error("Invalid key IDs");
  const inputs: string[] = [];
  for (const [i, alg] of algs.entries()) {
    const ed = alg === "ed25519";
    const jwk = keys.find(
      (k) =>
        k.kid === keyIds[i] &&
        (ed
          ? k.kty === "OKP" && k.crv === "Ed25519" && k.alg === "Ed25519"
          : k.kty === "AKP" && k.alg === "ML-DSA-44"),
    );
    if (!jwk) throw Error("Trusted key unavailable");
    const raw = (ed ? jwk.x : jwk.pub)!;
    const bytes = decode(raw.replace(/-/g, "+").replace(/_/g, "/"));
    const prefix = ed
      ? "302a300506032b6570032100"
      : "30820532300b06096086480165030403110382052100";
    const der = new Uint8Array(prefix.length / 2 + bytes.length);
    der.set(Uint8Array.from(prefix.match(/../g)!, (x) => parseInt(x, 16)));
    der.set(bytes, prefix.length / 2);
    const key = await crypto.subtle.importKey("spki", der, native[alg], false, [
      "verify",
    ]);
    const p = params(alg, jwk.kid, c.timestamp, c.nonce),
      label = labels[alg] + "=",
      part = parts[i];
    if (!part.startsWith(label + ":") || !part.endsWith(":"))
      throw Error("Invalid signature encoding");
    const sig = decode(part.slice(label.length + 1, -1));
    if (
      part !== label + ":" + b64(sig.buffer) + ":" ||
      !(await crypto.subtle.verify(
        native[alg],
        key,
        sig,
        base(target, r.digest, p),
      ))
    )
      throw Error("Invalid " + alg + " signature");
    inputs.push(label + p);
  }
  if (inputs.join(", ") !== r.input)
    throw Error("Signature parameters do not match");
  return {
    claims: c,
    expired: Date.now() / 1000 >= c.timestamp + ttl,
    future: Date.now() / 1000 < c.timestamp - 5,
  };
}
