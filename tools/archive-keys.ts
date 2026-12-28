import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { PublicKey } from "../src/profile.ts";
const origin = process.argv[2];
if (
  !origin ||
  new URL(origin).origin !== origin ||
  !origin.startsWith("https://")
)
  throw Error("Usage: npm run archive-keys -- https://issuer.example");
const path = "src/key-history.json";
const history: { issuer: string; keys: PublicKey[] } = JSON.parse(
  readFileSync(path, "utf8"),
);
if (history.issuer !== origin)
  throw Error(
    "Archive belongs to a different issuer; configure a separate archive first",
  );
const response = await fetch(origin + "/.well-known/jwks.json", {
  redirect: "error",
});
if (!response.ok)
  throw Error("Could not retrieve issuer keys: HTTP " + response.status);
const data = (await response.json()) as { keys: PublicKey[] };
if (!Array.isArray(data.keys)) throw Error("Invalid JWKS");
const map = new Map(history.keys.map((k) => [k.kid, k]));
for (const k of data.keys) {
  const ed = k.kty === "OKP" && k.crv === "Ed25519" && k.alg === "Ed25519";
  if (!ed && !(k.kty === "AKP" && k.alg === "ML-DSA-44"))
    throw Error("Unsupported key");
  const bytes = Buffer.from((ed ? k.x : k.pub) ?? "", "base64url");
  if (bytes.length !== (ed ? 32 : 1312)) throw Error("Invalid public key");
  const prefix = Buffer.from(
    ed
      ? "302a300506032b6570032100"
      : "30820532300b06096086480165030403110382052100",
    "hex",
  );
  if (
    createHash("sha256")
      .update(Buffer.concat([prefix, bytes]))
      .digest("base64url") !== k.kid
  )
    throw Error("Invalid key ID");
  const old = map.get(k.kid);
  if (old && JSON.stringify(old) !== JSON.stringify(k))
    throw Error("Conflicting key ID");
  map.set(k.kid, k);
}
writeFileSync(
  path,
  JSON.stringify({ issuer: origin, keys: [...map.values()] }, null, 2) + "\n",
);
console.log("Archived", map.size, "public keys for", origin, "in", path);
