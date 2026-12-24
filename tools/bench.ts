import { randomBytes } from "node:crypto";
import { cpus } from "node:os";
import { local } from "./runtime.ts";
import { accept, modes } from "../src/profile.ts";
import { capture, verify, type Pins } from "./verify.ts";
const n = Number(process.env.SAMPLES ?? 500);
if (!Number.isInteger(n) || n < 10) throw Error("Need at least ten samples");
// Allow all benchmark requests through the local limiter, including warmup.
const m = local(3 * (n + 40) + 1);
function stats(values: number[]) {
  values.sort((a, b) => a - b);
  const pct = (p: number) => +values[Math.ceil(p * n) - 1].toFixed(3);
  return {
    p50: pct(0.5),
    p95: pct(0.95),
    p99: pct(0.99),
    mean: +(values.reduce((a, b) => a + b, 0) / n).toFixed(3),
  };
}
try {
  const origin = await m.ready;
  const target = new URL("/attest", origin).href;
  const pins = (await (
    await fetch(new URL("/.well-known/jwks.json", origin))
  ).json()) as Pins;
  const results = [];
  for (const mode of modes) {
    const requests: number[] = [],
      verifies: number[] = [];
    let size = 0;
    for (let i = -40; i < n; i++) {
      const nonce = randomBytes(32).toString("base64url");
      const headers = {
        "accept-signature": accept(mode, nonce),
        "cf-connecting-ip": "192.0.2.1",
      };
      const start = performance.now();
      const response = await fetch(target, { headers });
      const receipt = await capture(response, target);
      const mid = performance.now();
      await verify(receipt, pins, target, mode, nonce);
      const end = performance.now();
      if (i >= 0) {
        requests.push(mid - start);
        verifies.push(end - mid);
        size = Buffer.byteLength(receipt.signature);
      }
    }
    results.push({
      mode,
      request_ms: stats(requests),
      verify_ms: stats(verifies),
      signature_header_value_bytes: size,
    });
  }
  console.log(
    JSON.stringify(
      {
        runtime: process.version,
        arch: process.arch,
        cpu: cpus()[0]?.model,
        samplesPerMode: n,
        warmup: 40,
        concurrency: 1,
        results,
      },
      null,
      2,
    ),
  );
} finally {
  await m.dispose();
}
