export { formatProofAge } from "./relative-time.ts";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import {
  accept,
  base,
  b64,
  decode,
  digestOf,
  labels,
  params,
  select,
  ttl,
  type Mode,
  type PublicKey,
  type Receipt,
} from "./profile.ts";

export async function verifyLocal(
  receipt: Receipt,
  keys: PublicKey[],
  origin: string,
  expectedMode: Mode,
  trusted: string[],
) {
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    ![origin + "/attest", origin + "/proof"].includes(receipt.target)
  )
    throw Error("Issuer does not match the expected origin");
  if (
    typeof receipt.body !== "string" ||
    receipt.body.length > 512 ||
    !Array.isArray(keys)
  )
    throw Error("Invalid receipt");
  const c = JSON.parse(receipt.body);
  if (
    c.v !== 1 ||
    typeof c.ip !== "string" ||
    !Number.isSafeInteger(c.timestamp) ||
    c.mode !== expectedMode
  )
    throw Error("Invalid claims or unexpected signature mode");
  accept(expectedMode, c.nonce);
  if ((await digestOf(receipt.body)) !== receipt.digest)
    throw Error("Body digest does not match");
  const algs = select(expectedMode),
    parts = receipt.signature.split(", ");
  const ids = Array.from(
    receipt.input.matchAll(/;keyid="([A-Za-z0-9_-]{43})"/g),
    (m) => m[1],
  );
  if (parts.length !== algs.length || ids.length !== algs.length)
    throw Error("Invalid signatures or key IDs");
  const inputs: string[] = [];
  for (const [i, alg] of algs.entries()) {
    if (!trusted.includes(ids[i])) throw Error("Key ID not trusted: " + ids[i]);
    const ed = alg === "ed25519";
    const jwk = keys.find(
      (k) =>
        k.kid === ids[i] &&
        (ed
          ? k.kty === "OKP" && k.crv === "Ed25519" && k.alg === "Ed25519"
          : k.kty === "AKP" && k.alg === "ML-DSA-44"),
    );
    if (!jwk) throw Error("Public key missing for " + ids[i]);
    const raw = decode(
      (ed ? jwk.x! : jwk.pub!).replace(/-/g, "+").replace(/_/g, "/"),
    );
    if (raw.length !== (ed ? 32 : 1312))
      throw Error("Invalid public key length");
    const prefix = ed
      ? "302a300506032b6570032100"
      : "30820532300b06096086480165030403110382052100";
    const der = new Uint8Array(prefix.length / 2 + raw.length);
    der.set(Uint8Array.from(prefix.match(/../g)!, (x) => parseInt(x, 16)));
    der.set(raw, prefix.length / 2);
    const kid = b64(await crypto.subtle.digest("SHA-256", der))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    if (kid !== ids[i]) throw Error("Public key fingerprint mismatch");
    const p = params(alg, ids[i], c.timestamp, c.nonce),
      label = labels[alg] + "=",
      part = parts[i];
    if (!part.startsWith(label + ":") || !part.endsWith(":"))
      throw Error("Invalid signature encoding");
    const sig = decode(part.slice(label.length + 1, -1));
    if (
      part !== label + ":" + b64(sig.buffer) + ":" ||
      sig.length !== (ed ? 64 : 2420)
    )
      throw Error("Invalid signature encoding");
    const msg = base(receipt.target, receipt.digest, p);
    const valid = ed
      ? await crypto.subtle.verify(
          "Ed25519",
          await crypto.subtle.importKey("spki", der, "Ed25519", false, [
            "verify",
          ]),
          sig,
          msg,
        )
      : ml_dsa44.verify(sig, msg, raw);
    if (!valid) throw Error("Invalid " + alg + " signature");
    inputs.push(label + p);
  }
  if (inputs.join(", ") !== receipt.input)
    throw Error("Signature parameters do not match");
  return {
    claims: c,
    expired: Date.now() / 1000 >= c.timestamp + ttl,
    future: Date.now() / 1000 < c.timestamp - 5,
  };
}
