import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { accept, ttl, type Mode } from "../src/profile.ts";
import { capture, verify } from "./verify.ts";
const [cmd, url, m, nonce, keys, file, option] = process.argv.slice(2);
const mode = m as Mode;
const read = (name: string) => JSON.parse(readFileSync(name, "utf8"));
if (cmd === "nonce") console.log(randomBytes(32).toString("base64url"));
else if (cmd === "header")
  console.log("Accept-Signature: " + accept(mode, nonce));
else if (cmd === "request") {
  const target = new URL("/attest", url).href;
  const response = await fetch(target, {
    redirect: "error",
    headers: { "Accept-Signature": accept(mode, nonce) },
  });
  console.log(JSON.stringify(await capture(response, target), null, 2));
} else if (cmd === "verify") {
  if (option && option !== "--fresh") throw Error("Unknown verify option");
  const supplied = new URL(url);
  if (
    !["/", "/attest", "/proof"].includes(supplied.pathname) ||
    supplied.search ||
    supplied.hash
  )
    throw Error("Expected an issuer origin or an /attest or /proof URL");
  const target =
    supplied.origin + (supplied.pathname === "/proof" ? "/proof" : "/attest");
  const claims = await verify(
    read(file),
    read(keys),
    target,
    mode,
    nonce,
    undefined,
    option === "--fresh",
  );
  const now = Math.floor(Date.now() / 1000);
  console.error(
    now < claims.timestamp - 5
      ? "Signature valid; timestamp is in the future"
      : now >= claims.timestamp + ttl
        ? "Signature valid; receipt expired"
        : "Signature valid; receipt is within its validity period",
  );
  console.log(JSON.stringify(claims));
} else
  throw Error(
    "Use nonce | header - MODE NONCE | request ORIGIN MODE NONCE | verify ORIGIN MODE NONCE JWKS RECEIPT [--fresh]",
  );
