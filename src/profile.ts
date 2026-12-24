export const modes = ["classic", "quantum", "hybrid"] as const;
export type Mode = (typeof modes)[number];
export const algorithms = ["ed25519", "ml-dsa-44"] as const;
export type Alg = (typeof algorithms)[number];
export const native = { ed25519: "Ed25519", "ml-dsa-44": "ML-DSA-44" };
export const labels = { ed25519: "ed", "ml-dsa-44": "pq" };
export const covered = '("@status" "content-digest" "@target-uri";req)';
export const ttl = 60;
export const bytes = (s: string) => new TextEncoder().encode(s);
export const b64 = (a: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(a)));
export const decode = (v: string) =>
  Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
export type PublicKey = {
  kid: string;
  kty: string;
  alg: string;
  x?: string;
  pub?: string;
  crv?: string;
};
export type Receipt = {
  target: string;
  body: string;
  digest: string;
  input: string;
  signature: string;
};
export function select(mode: Mode) {
  if (!modes.includes(mode)) throw Error("Invalid mode");
  return algorithms.filter(
    (a) => mode === "hybrid" || (a === "ed25519") === (mode === "classic"),
  );
}
export function accept(mode: Mode, nonce: string) {
  if (!/^[a-zA-Z0-9_-]{22,86}$/.test(nonce))
    throw Error("Expected a base64url challenge of 22–86 characters");
  return select(mode)
    .map(
      (a) =>
        labels[a] + "=" + covered + ';alg="' + a + '";nonce="' + nonce + '"',
    )
    .join(", ");
}
export function parse(s: string) {
  const nonce = /;nonce="([A-Za-z0-9_-]{22,86})"/.exec(s)?.[1];
  if (nonce)
    for (const mode of modes)
      if (accept(mode, nonce) === s) return { mode, nonce };
  throw Error("Invalid Accept-Signature");
}
export async function digestOf(body: string) {
  return (
    "sha-256=:" + b64(await crypto.subtle.digest("SHA-256", bytes(body))) + ":"
  );
}
export function params(a: Alg, kid: string, time: number, nonce: string) {
  return (
    covered +
    ";created=" +
    time +
    ";expires=" +
    (time + ttl) +
    ';nonce="' +
    nonce +
    '";keyid="' +
    kid +
    '";alg="' +
    a +
    '";tag="ipattest-v1"'
  );
}
export function base(target: string, digest: string, p: string) {
  return bytes(
    [
      '"@status": 200',
      '"content-digest": ' + digest,
      '"@target-uri";req: ' + target,
      '"@signature-params": ' + p,
    ].join("\n"),
  );
}
