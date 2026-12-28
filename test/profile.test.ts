import { test, after } from "node:test";
import assert from "node:assert/strict";
import { local } from "../tools/runtime.ts";
import { capture, verify, type Pins } from "../tools/verify.ts";
import { accept, modes, digestOf, type Mode } from "../src/profile.ts";
const m = local();
after(() => m.dispose());
const origin = "https://example.org",
  target = origin + "/attest",
  nonce = "x".repeat(32);
const pins = (await (
  await m.dispatchFetch(origin + "/.well-known/jwks.json")
).json()) as Pins;
const get = (mode: Mode, ip = "192.0.2.1") =>
  m.dispatchFetch(target, {
    headers: {
      "cf-connecting-ip": ip,
      "x-forwarded-for": "198.51.100.88",
      "accept-signature": accept(mode, nonce),
    },
  });
for (const mode of modes)
  test(mode + " round trip", async () => {
    const r = await get(mode);
    assert.match(r.headers.get("cache-control")!, /no-store/);
    const proof = await capture(r, target);
    assert.equal(
      (await verify(proof, pins, target, mode, nonce)).ip,
      "192.0.2.1",
    );
  });
test("IPv6", async () =>
  assert.equal(
    (
      await verify(
        await capture(await get("quantum", "2001:db8::1"), target),
        pins,
        target,
        "quantum",
        nonce,
      )
    ).ip,
    "2001:db8::1",
  ));
const h = await capture(await get("hybrid"), target);
const time = JSON.parse(h.body).timestamp;
const body = h.body.replace("192.0.2.1", "192.0.2.2");
for (const [name, patch] of Object.entries({
  "modified IP and recomputed digest": { body, digest: await digestOf(body) },
  "removed second signature": { signature: h.signature.split(", ")[0] },
  "damaged first signature": {
    signature: h.signature.replace(
      /ed=:(.)/,
      (_, s) => "ed=:" + (s === "A" ? "B" : "A"),
    ),
  },
  "damaged second signature": {
    signature: h.signature.replace(
      /pq=:(.)/,
      (_, s) => "pq=:" + (s === "A" ? "B" : "A"),
    ),
  },
  "modified expiry": { input: h.input.replace("expires=", "expires=1") },
  "changed issuer": { target: "https://other.org/attest" },
}))
  test(name, () =>
    assert.rejects(verify({ ...h, ...patch }, pins, target, "hybrid", nonce)),
  );
test("expired", () =>
  assert.rejects(verify(h, pins, target, "hybrid", nonce, time + 60, true)));
test("future", () =>
  assert.rejects(verify(h, pins, target, "hybrid", nonce, time - 6, true)));
test("wrong nonce", () =>
  assert.rejects(verify(h, pins, target, "hybrid", nonce + "A")));
test("reject downgrade", async () =>
  assert.rejects(
    verify(
      await capture(await get("classic"), target),
      pins,
      target,
      "hybrid",
      nonce,
    ),
  ));
test("untrusted key", () =>
  assert.rejects(verify(h, { keys: [] }, target, "hybrid", nonce)));
test("bad challenge", async () =>
  assert.equal(
    (
      await m.dispatchFetch(target, {
        headers: { "cf-connecting-ip": "192.0.2.3", "accept-signature": "bad" },
      })
    ).status,
    400,
  ));
test("reject worker header", async () =>
  assert.equal(
    (
      await m.dispatchFetch(target, {
        headers: {
          "cf-worker": "example.org",
          "accept-signature": accept("classic", nonce),
        },
      })
    ).status,
    403,
  ));
test("reject POST", async () =>
  assert.equal(
    (await m.dispatchFetch(target, { method: "POST" })).status,
    405,
  ));
test("reject query", async () =>
  assert.equal((await m.dispatchFetch(target + "?ip=192.0.2.2")).status, 400));
test("rate limit is per IP and does not affect discovery", async () => {
  for (let i = 0; i < 5; i++)
    assert.equal((await get("classic", "192.0.2.10")).status, 200);
  const limited = await get("classic", "192.0.2.10");
  assert.equal(limited.status, 429);
  assert.match(limited.headers.get("cache-control")!, /no-store/);
  assert.equal((await get("classic", "192.0.2.11")).status, 200);
  assert.equal(
    (await m.dispatchFetch(origin + "/.well-known/jwks.json")).status,
    200,
  );
});

test("historical receipt remains verifiable", async () =>
  assert.equal(
    (await verify(h, pins, target, "hybrid", nonce, time + 3600)).ip,
    "192.0.2.1",
  ));

test("homepage verification accepts a receipt and rejects modified signatures", async () => {
  const post = (receipt: unknown) =>
    m.dispatchFetch(origin + "/verify", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "192.0.2.12",
      },
      body: JSON.stringify(receipt),
    });
  const valid = await post(h);
  assert.equal(valid.status, 200);
  assert.equal(
    ((await valid.json()) as { claims: { ip: string } }).claims.ip,
    "192.0.2.1",
  );
  const broken = {
    ...h,
    signature: h.signature.replace(
      /pq=:(.)/,
      (_, c: string) => "pq=:" + (c === "A" ? "B" : "A"),
    ),
  };
  assert.equal((await post(broken)).status, 400);
  assert.match(
    (await m.dispatchFetch(origin + "/")).headers.get("content-type")!,
    /text\/html/,
  );
});
