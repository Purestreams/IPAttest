import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { buildSync } from "esbuild";
import { generate } from "./keys.ts";
export function local(rateLimit = 5) {
  const script = buildSync({
    entryPoints: ["src/index.ts"],
    bundle: true,
    platform: "neutral",
    external: ["node:net"],
    format: "esm",
    write: false,
  }).outputFiles[0].text;
  return new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      workers: [
        {
          name: "ipattest",
          modules: true,
          script,
          compatibilityDate: "2026-12-01",
          compatibilityFlags: ["webcrypto_modern_algorithms", "nodejs_compat"],
          bindings: { IPATTEST_KEYS: generate() },
          ratelimits: {
            VERIFY_RATE_LIMIT: {
              namespace_id: "1002",
              simple: { limit: 30, period: 60 },
            },
            ATTEST_RATE_LIMIT: {
              namespace_id: "1001",
              simple: { limit: rateLimit, period: 60 },
            },
          },
        },
      ],
    }),
  );
}
