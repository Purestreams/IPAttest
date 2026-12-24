import {
  existsSync,
  writeFileSync,
  readFileSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { generate } from "./keys.ts";
if (!existsSync(".dev.vars")) {
  writeFileSync(".dev.vars", "IPATTEST_KEYS=" + generate() + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  console.log("Created a new signing identity. Back up .dev.vars securely.");
}
const data = readFileSync(".dev.vars", "utf8").trim();
if (!/^IPATTEST_KEYS=[A-Za-z0-9+/]+=*$/.test(data))
  throw Error("Expected only IPATTEST_KEYS in .dev.vars");
const dir = mkdtempSync(join(tmpdir(), "ipattest-"));
try {
  const path = join(dir, "secret.json");
  writeFileSync(
    path,
    JSON.stringify({ IPATTEST_KEYS: data.slice("IPATTEST_KEYS=".length) }),
    { mode: 0o600 },
  );
  const args = [
    "node_modules/wrangler/bin/wrangler.js",
    "deploy",
    "--secrets-file",
    path,
  ];
  if (process.argv.includes("--dry-run")) args.push("--dry-run");
  const result = spawnSync(process.execPath, args, { stdio: "inherit" });
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
