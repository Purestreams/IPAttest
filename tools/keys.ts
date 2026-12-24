import { generateKeyPairSync, createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
export function generate() {
  const keys = (["ed25519", "ml-dsa-44"] as const).map((alg) => {
    const { privateKey, publicKey } =
      alg === "ed25519"
        ? generateKeyPairSync("ed25519")
        : generateKeyPairSync("ml-dsa-44");
    const spki = publicKey.export({ type: "spki", format: "der" });
    const kid = createHash("sha256").update(spki).digest("base64url");
    const x = spki
      .subarray(alg === "ed25519" ? -32 : -1312)
      .toString("base64url");
    const jwk =
      alg === "ed25519"
        ? { kid, kty: "OKP", crv: "Ed25519", alg: "Ed25519", x }
        : { kid, kty: "AKP", alg: "ML-DSA-44", pub: x };
    return {
      jwk,
      pkcs8: privateKey
        .export({ type: "pkcs8", format: "der" })
        .toString("base64"),
    };
  });
  return Buffer.from(JSON.stringify(keys)).toString("base64");
}
if (import.meta.main) {
  writeFileSync(".dev.vars", "IPATTEST_KEYS=" + generate() + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  console.log("Created .dev.vars. Keep it private and back it up securely.");
}
