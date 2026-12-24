import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { accept, type Mode } from "../src/profile.ts";
import { capture, verify } from "./verify.ts";
const [cmd, url, m, nonce, keys, file] = process.argv.slice(2);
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
  console.log(
    JSON.stringify(
      await verify(
        read(file),
        read(keys),
        new URL("/attest", url).href,
        mode,
        nonce,
      ),
    ),
  );
} else
  throw Error(
    "Use nonce | header - MODE NONCE | request ORIGIN MODE NONCE | verify ORIGIN MODE NONCE JWKS RECEIPT",
  );
