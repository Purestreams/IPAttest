# Local benchmark

AMD EPYC 9V74 x64, Node 24.24.0, Miniflare 5.20261217.1 and workerd 2026-12-17. The run uses a single outstanding request and local HTTP. Public key discovery loads the signing keys before timing starts. Each mode warms up for 40 iterations, then collects 500 requests with independent random challenges. All 1,500 measured responses were verified. Times in ms.

| Mode | HTTP p50 | p95 | p99 | Offline p50 | p95 | p99 | Signature field value bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Classic | 5.547 | 11.804 | 17.842 | 0.781 | 2.198 | 3.903 | 93 |
| Quantum | 5.258 | 11.086 | 19.076 | 0.766 | 2.714 | 4.098 | 3233 |
| Hybrid | 5.109 | 11.966 | 25.416 | 0.926 | 2.613 | 4.089 | 3328 |

HTTP includes Node fetch, loopback, the Miniflare proxy, Worker processing and response capture. Verification includes parsing, checking key fingerprints, public key import, digest and signature checks. Field sizes exclude Signature-Input and other headers. Timings include scheduling and runtime overhead. Small differences between medians cannot establish which primitive is fastest. These results do not measure billed Worker CPU time, cold starts, internet latency, Cortex-A53 performance or capacity under load. For a larger run use `SAMPLES=2000 npm run bench`. Measure actual CPU percentiles in the deployed Worker metrics before relying on a free-tier budget.
