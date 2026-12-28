import { test, after } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { local } from "../tools/runtime.ts";
import { verifyLocal } from "../src/browser-verify.ts";
import { verifyReceipt } from "../src/web-verify.ts";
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

test("browser verification validates hybrid signatures and trusted key IDs", async () => {
  const trusted = pins.keys.map((k) => k.kid);
  assert.equal(
    (await verifyLocal(h, pins.keys, origin, "hybrid", trusted)).claims.ip,
    "192.0.2.1",
  );
  await assert.rejects(
    verifyLocal(h, pins.keys, origin, "hybrid", []),
    /not trusted/,
  );
  await assert.rejects(
    verifyLocal(h, pins.keys, "https://other.example", "hybrid", trusted),
  );
  await assert.rejects(verifyLocal(h, pins.keys, origin, "classic", trusted));
  await assert.rejects(
    verifyLocal(
      { ...h, body: h.body.replace("192.0.2.1", "192.0.2.9") },
      pins.keys,
      origin,
      "hybrid",
      trusted,
    ),
  );
  const bad = {
    ...h,
    signature: h.signature.replace(
      /pq=:(.)/,
      (_, c: string) => "pq=:" + (c === "A" ? "B" : "A"),
    ),
  };
  await assert.rejects(verifyLocal(bad, pins.keys, origin, "hybrid", trusted));
});
for (const mode of ["classic", "quantum"] as const)
  test("browser verification supports " + mode, async () => {
    const receipt = await capture(await get(mode, "192.0.2.20"), target);
    const result = await verifyLocal(
      receipt,
      pins.keys,
      origin,
      mode,
      pins.keys.map((k) => k.kid),
    );
    assert.equal(result.claims.mode, mode);
  });
test("historical keys are selected by signed key ID", async () => {
  const extra = pins.keys.map((k) => ({ ...k, kid: "A".repeat(43) }));
  assert.equal(
    (await verifyReceipt(h, [...extra, ...pins.keys], target)).claims.ip,
    "192.0.2.1",
  );
  assert.equal(
    (
      await verify(
        h,
        { keys: [...extra, ...pins.keys] },
        target,
        "hybrid",
        nonce,
      )
    ).ip,
    "192.0.2.1",
  );
});

test("archived issuer keys verify a recorded historical hybrid receipt", async () => {
  const doc = readFileSync("README.md", "utf8");
  const section = doc.split("### Hybrid signatures and body verification")[1];
  const headers = section.match(/```http\n([\s\S]*?)\n```/)![1];
  const body = JSON.stringify(
    JSON.parse(section.match(/```json\n([\s\S]*?)\n```/)![1]),
  );
  const getHeader = (name: string) =>
    headers
      .split("\n")
      .find((line) => line.startsWith(name + ": "))!
      .slice(name.length + 2);
  const receipt = {
    target: "https://ipa.amiya.eu.org/attest",
    body,
    digest: getHeader("content-digest"),
    input: getHeader("signature-input"),
    signature: getHeader("signature"),
  };
  const history = JSON.parse(readFileSync("src/key-history.json", "utf8")) as {
    keys: Pins["keys"];
  };
  const ids = history.keys.map((k) => k.kid);
  assert.equal(
    (
      await verifyLocal(
        receipt,
        history.keys,
        "https://ipa.amiya.eu.org",
        "hybrid",
        ids,
      )
    ).claims.mode,
    "hybrid",
  );
  assert.equal(
    (await verifyReceipt(receipt, history.keys, receipt.target)).expired,
    true,
  );
  const jwks = (await (
    await m.dispatchFetch("https://ipa.amiya.eu.org/.well-known/jwks.json")
  ).json()) as Pins;
  assert.ok(ids.every((id) => jwks.keys.some((k) => k.kid === id)));
});

test("Cloudflare network metadata is signed and absent values remain optional", async () => {
  const { default: worker } = await import("../src/index.ts");
  const { generate } = await import("../tools/keys.ts");
  const limiter = { limit: async () => ({ success: true }) };
  const env = {
    IPATTEST_KEYS: generate(),
    ATTEST_RATE_LIMIT: limiter,
    VERIFY_RATE_LIMIT: limiter,
  };
  const request = new Request(target, {
    headers: {
      "cf-connecting-ip": "192.0.2.40",
      "accept-signature": accept("hybrid", nonce),
    },
  });
  Object.defineProperty(request, "cf", {
    value: {
      asn: 64500,
      asOrganization: "Example Network",
      country: "US",
      colo: "SJC",
    },
  });
  const signed = await worker.fetch(request, env);
  const receipt = await capture(signed, target);
  const jwks = (await (
    await worker.fetch(new Request(origin + "/.well-known/jwks.json"), env)
  ).json()) as Pins;
  const claims = await verify(receipt, jwks, target, "hybrid", nonce);
  assert.deepEqual(
    [claims.asn, claims.asOrganization, claims.country, claims.colo],
    [64500, "Example Network", "US", "SJC"],
  );
  const forged = receipt.body.replace('"asn":64500', '"asn":64501');
  await assert.rejects(
    verify(
      { ...receipt, body: forged, digest: await digestOf(forged) },
      jwks,
      target,
      "hybrid",
      nonce,
    ),
  );
  const noCf = new Request(target, {
    headers: {
      "cf-connecting-ip": "192.0.2.41",
      "accept-signature": accept("classic", nonce),
    },
  });
  const missing = (await (await worker.fetch(noCf, env)).json()) as {
    asn: number | null;
    asOrganization: string | null;
    country: string | null;
    colo: string | null;
  };
  assert.deepEqual(
    [missing.asn, missing.asOrganization, missing.country, missing.colo],
    [null, null, null, null],
  );
});

test("network metadata stays within receipt size limits", async () => {
  const { networkObservation } = await import("../src/observation.ts");
  const metadata = networkObservation({
    asn: 4294967295,
    asOrganization: "X".repeat(158),
    country: "US",
    colo: "SJC",
  });
  assert.equal(metadata.asOrganization?.length, 158);
  const body = JSON.stringify({
    v: 1,
    ip: "ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255",
    timestamp: 9999999999,
    nonce: "x".repeat(86),
    mode: "hybrid",
    ...metadata,
  });
  assert.ok(body.length <= 512);
  assert.equal(
    networkObservation({ asOrganization: "X".repeat(200) }).asOrganization,
    null,
  );
});

test("direct proof returns a verifiable hybrid JSON receipt with a fresh nonce", async () => {
  const proofTarget = origin + "/proof";
  const headers = { "cf-connecting-ip": "192.0.2.50" };
  const response = await m.dispatchFetch(proofTarget, { headers });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  const receipt = (await response.json()) as typeof h;
  const claims = JSON.parse(receipt.body);
  assert.equal(receipt.target, proofTarget);
  assert.equal(claims.mode, "hybrid");
  assert.match(claims.nonce, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(
    (await verify(receipt, pins, proofTarget, "hybrid", claims.nonce)).ip,
    "192.0.2.50",
  );
  assert.equal(
    (
      await verifyLocal(
        receipt,
        pins.keys,
        origin,
        "hybrid",
        pins.keys.map((k) => k.kid),
      )
    ).claims.ip,
    "192.0.2.50",
  );
  const result = await m.dispatchFetch(origin + "/verify", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": "192.0.2.50",
    },
    body: JSON.stringify(receipt),
  });
  assert.equal(result.status, 200);
  const next = (await (
    await m.dispatchFetch(proofTarget, { headers })
  ).json()) as typeof h;
  assert.notEqual(JSON.parse(next.body).nonce, claims.nonce);
  await assert.rejects(
    verifyLocal(
      { ...receipt, target: origin + "/attest" },
      pins.keys,
      origin,
      "hybrid",
      pins.keys.map((k) => k.kid),
    ),
  );
});

test("direct proof accepts a verifier challenge and requested mode", async () => {
  const proofTarget = origin + "/proof";
  const response = await m.dispatchFetch(proofTarget, {
    headers: {
      "cf-connecting-ip": "192.0.2.51",
      "accept-signature": accept("classic", nonce),
    },
  });
  assert.equal(response.status, 200);
  const receipt = (await response.json()) as typeof h;
  assert.equal(
    (await verify(receipt, pins, proofTarget, "classic", nonce)).mode,
    "classic",
  );
  const bad = await m.dispatchFetch(proofTarget, {
    headers: { "cf-connecting-ip": "192.0.2.51", "accept-signature": "bad" },
  });
  assert.equal(bad.status, 400);
});

test("user context is signed on proof and attest requests", async () => {
  const context = "我的项目：α-123";
  const encoded = Buffer.from(context, "utf8").toString("base64url");
  for (const [path, ip] of [
    ["/proof", "192.0.2.60"],
    ["/attest", "192.0.2.61"],
  ] as const) {
    const targetUrl = origin + path;
    const headers = {
      "cf-connecting-ip": ip,
      "accept-signature": accept("hybrid", nonce),
      "ipattest-context": encoded,
    };
    const response = await m.dispatchFetch(targetUrl, { headers });
    assert.equal(response.status, 200);
    const receipt =
      path === "/proof"
        ? ((await response.json()) as typeof h)
        : await capture(response, targetUrl);
    assert.equal(
      (await verify(receipt, pins, targetUrl, "hybrid", nonce)).context,
      context,
    );
    assert.equal(
      (
        await verifyLocal(
          receipt,
          pins.keys,
          origin,
          "hybrid",
          pins.keys.map((k) => k.kid),
        )
      ).claims.context,
      context,
    );
    const forged = receipt.body.replace(context, "attacker");
    await assert.rejects(
      verify(
        { ...receipt, body: forged, digest: await digestOf(forged) },
        pins,
        targetUrl,
        "hybrid",
        nonce,
      ),
    );
  }
});

test("user context rejects invalid encoding, control characters and oversized text", async () => {
  const { parseContext } = await import("../src/context.ts");
  assert.equal(parseContext(null), undefined);
  assert.equal(
    parseContext(Buffer.from("a".repeat(64)).toString("base64url")),
    "a".repeat(64),
  );
  for (const invalid of [
    "",
    "***",
    "YQ==",
    Buffer.from("x".repeat(65)).toString("base64url"),
    Buffer.from("a\nb").toString("base64url"),
    "_w",
  ])
    assert.throws(() => parseContext(invalid));
  const response = await m.dispatchFetch(origin + "/proof", {
    headers: {
      "cf-connecting-ip": "192.0.2.62",
      "ipattest-context": Buffer.from("x".repeat(65)).toString("base64url"),
    },
  });
  assert.equal(response.status, 400);
  const body = JSON.stringify({
    v: 1,
    ip: "ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255",
    timestamp: Number.MAX_SAFE_INTEGER,
    nonce: "x".repeat(86),
    mode: "hybrid",
    asn: 4294967295,
    asOrganization: "x".repeat(158),
    country: "US",
    colo: "SJC",
    context: "x".repeat(64),
  });
  assert.ok(body.length <= 512);
});

test("oversized serialized context is rejected instead of issuing an unverifiable receipt", async () => {
  const { default: worker } = await import("../src/index.ts");
  const { generate } = await import("../tools/keys.ts");
  const limiter = { limit: async () => ({ success: true }) };
  const env = {
    IPATTEST_KEYS: generate(),
    ATTEST_RATE_LIMIT: limiter,
    VERIFY_RATE_LIMIT: limiter,
  };
  const challenge = "x".repeat(86);
  const request = new Request(origin + "/proof", {
    headers: {
      "cf-connecting-ip": "ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255",
      "accept-signature": accept("hybrid", challenge),
      "ipattest-context": Buffer.from("\\".repeat(64)).toString("base64url"),
    },
  });
  Object.defineProperty(request, "cf", {
    value: {
      asn: 4294967295,
      asOrganization: "x".repeat(158),
      country: "US",
      colo: "SJC",
    },
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 400);
  assert.match(await response.text(), /Context too long/);
});

test("proof age uses local clock and handles past, future and invalid times", async () => {
  const { formatProofAge } = await import("../src/relative-time.ts");
  const now = 1_800_000_000_000;
  assert.equal(formatProofAge(now / 1000 - 120, now, "en"), "2 minutes ago");
  assert.equal(formatProofAge(now / 1000 - 7200, now, "en"), "2 hours ago");
  assert.equal(formatProofAge(now / 1000 - 172800, now, "en"), "2 days ago");
  assert.equal(formatProofAge(now / 1000 + 120, now, "en"), "in 2 minutes");
  assert.equal(
    formatProofAge(Number.MAX_SAFE_INTEGER, now, "en"),
    "Time unavailable",
  );
});
