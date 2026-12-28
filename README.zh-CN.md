# IPAttest

**可独立验证的 IP 网络观测证明。**

[English](README.md) · 简体中文 · [在线实例](https://ipa.amiya.eu.org/) · [部署](#部署)

IPAttest 是一个基于 TypeScript 和 Cloudflare Workers 的参考实现，使用 RFC 9421 HTTP Message Signatures 签发短时有效的 IP 观测收据。验证者持有可信的发行方公钥后，可以离线验证原始正文、签名、目标地址、挑战值和有效期。

## 为什么需要 IPAttest？

普通 IP 查询服务返回的 JSON 可以告诉你出口地址，但第三方无法仅凭一份 JSON 判断它是否真实来自该服务。IPAttest 将 Cloudflare 观察到的 IP、服务器时间和验证者提供的 nonce 绑定到数字签名中，让接收方可以独立验证这份观测。

一个潜在应用是校园网络访问：用户未来可以结合零知识证明，向资源提供者证明其 IP 属于允许的校园网段，而不直接披露具体地址。

**本项目只提供签名收据；零知识证明的生成和验证尚未实现。**

> **信任边界**：自托管 Worker 的运营者可以签发虚假观测，因此验证者必须信任发行方并独立核实其公钥。证明不代表 IP 所有权、用户身份、独占控制、持续连接或 Cloudflare 背书。收据本身包含明文 IP，不具备零知识隐私。代理和 NAT 会影响观测地址。此参考实现未经安全审计。

支持 `classic`（Ed25519）、`quantum`（ML-DSA-44）和 `hybrid`（两种签名均须通过）三种模式。收据包含 60 秒的新鲜度窗口；默认仍可验证历史签名。如需判断当前访问资格，验证者须检查新鲜度并生成、原子消费一次性 nonce，以防重放。

<!-- deploy -->
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Purestreams/IPAttest)
<!-- end -->

Worker 首页支持下载、导入完整证明包，并在浏览器本地验签，不会将收据发回服务器。演示页默认使用本站发布的公钥和发行方地址，证明包附带的公钥不会被用作信任来源。该演示依赖本站提供的公钥，不等同于独立核实发行方公钥。页面和验签脚本需先在线加载；加载后，导入证明包的验签无需网络请求。

## 在线实例

实例地址：[https://ipa.amiya.eu.org/](https://ipa.amiya.eu.org/)，公钥地址：[/.well-known/jwks.json](https://ipa.amiya.eu.org/.well-known/jwks.json)。

直接输出完整的 Hybrid 签名 JSON 收据：

```sh
curl -fsS https://ipa.amiya.eu.org/proof
wget -qO- https://ipa.amiya.eu.org/proof
```

`/proof` 对实际请求地址签名；未提供 `Accept-Signature` 时，由服务器生成随机 nonce。它与 `/attest` 共用限流额度；打开首页会请求这两个接口。服务器生成的 nonce 不能代替验证者独立生成的挑战。需要判断近期访问资格时，应通过 `Accept-Signature` 提供验证者生成的 nonce，并确保只使用一次。使用 CLI 验证保存的 `/proof` 收据时，发行方参数应填写完整的 `/proof` URL。网页支持导入原始收据或证明包；下载的证明包文件名包含收据中的 Unix 时间戳。

如需把用户提供的文本或标识绑定到签名正文，可使用 `IPAttest-Context` 请求头，值为不带填充的 UTF-8 Base64URL；解码后的文本须为 1–64 字节，且不能包含控制字符。若 JSON 转义与其他字段合计超过正文 512 字符限制，接口返回 HTTP 400，请缩短文本。例如（需要 Node.js）：

```sh
CONTEXT=$(node -e 'process.stdout.write(Buffer.from("my-project-123", "utf8").toString("base64url"))')
curl -fsS -H "IPAttest-Context: $CONTEXT" https://ipa.amiya.eu.org/proof
```

签名中的 `context` 由请求者提供，会以明文出现在收据里。发行方不会验证它的身份、所有权或是否构成完整信任链；验证者仍需将它与预期值比较。未提供请求头时省略该字段，旧收据仍可验证。网页会自动编码可选文本。

在项目根目录运行以下示例，获取一份 `hybrid` 收据并验证（需要 Node.js 24.7+）：

```sh
npm ci
URL=https://ipa.amiya.eu.org
curl -fsS "$URL/.well-known/jwks.json" > pins.json
N=$(node tools/cli.ts nonce)
node tools/cli.ts request "$URL" hybrid "$N" > receipt.json
node tools/cli.ts verify "$URL" hybrid "$N" pins.json receipt.json
```

`receipt.json` 保存原始响应正文（`body`）、`content-digest`（`digest`）、`signature-input`（`input`）和 `signature`。验签命令使用公钥检查摘要和签名，并检查目标 URL、模式、nonce；成功时输出已验证的声明。添加 `--fresh` 可检查有效期。`classic`、`quantum`、`hybrid` 都可以使用，但请求和验签时必须选择相同模式和 nonce。收据的新鲜度窗口为 60 秒；每次新请求都应生成新的 nonce。

例如，使用 `curl` 发起 `classic` 模式请求：

```sh
N=$(node tools/cli.ts nonce)
curl -fsS -i \
  -H "$(node tools/cli.ts header - classic "$N")" \
  "$URL/attest"
```

一次实际测试中，HTTP 200 响应的签名相关响应头如下：

```http
content-digest: sha-256=:dKkjwL7TRMdqpE89kh2H3REsQqvOtbnkIj1bhtViipg=:
signature-input: ed=("@status" "content-digest" "@target-uri";req);created=1798098835;expires=1798098895;nonce="OEcG1jHQMx9aH-Iqxv-n9qKzNoUpefR4VqP7qXyhqUs";keyid="eNsI5Y-cwdnlTNmQ7J5iWWuMPrk5uw3-5lXar7b99wI";alg="ed25519";tag="ipattest-v1"
signature: ed=:GmAWdXuVeyrRPUJ1qa9TC8X2KYgh/3fgfpG4SMoVd9YSHSPEp5B7XU1Mf6UIlVCN4UGaIkjlZJ9cPmGJp/etCA==:
```

对应响应正文整理如下（`ip` 为当时观察到的请求来源地址）：

```json
{
  "v": 1,
  "ip": "192.9.226.203",
  "timestamp": 1798098835,
  "nonce": "OEcG1jHQMx9aH-Iqxv-n9qKzNoUpefR4VqP7qXyhqUs",
  "mode": "classic"
}
```

实际响应中的 IP 是 Cloudflare 观察到的请求来源，可能随网络环境和时间变化。上面的响应和签名仅供展示，已超出新鲜度窗口；为方便阅读而缩进的 JSON 也不是用于计算摘要的原始字节。验签时必须保留原始正文，并使用新鲜请求的完整收据。示例直接下载公钥仅用于演示，生产环境必须通过独立可信渠道核实并固定公钥。请勿公开包含真实 IP 的收据。

### Hybrid 签名与正文验证示例

`hybrid` 模式对同一响应使用 Ed25519 和 ML-DSA-44 两种签名。先运行上面的 `hybrid` 请求和验签命令；验签成功时输出的 JSON 是已经验证的正文。下面是一次实际响应的签名相关头部：

<details>
<summary>展开历史 Hybrid 响应及完整签名</summary>

```http
content-digest: sha-256=:ac1Q93u05IkQWaVk+n1nFbAxzQSeVtw56SSFnwZqC14=:
signature-input: ed=("@status" "content-digest" "@target-uri";req);created=1798098932;expires=1798098992;nonce="B5IEsZqJnAXwK9Cwmr7yxIdt0r2RI56UvvW_LjJaZJU";keyid="eNsI5Y-cwdnlTNmQ7J5iWWuMPrk5uw3-5lXar7b99wI";alg="ed25519";tag="ipattest-v1", pq=("@status" "content-digest" "@target-uri";req);created=1798098932;expires=1798098992;nonce="B5IEsZqJnAXwK9Cwmr7yxIdt0r2RI56UvvW_LjJaZJU";keyid="_5fq1Jnw_OVhT2uZynP5oO0g16n9cT_Uu3tLVcXkXQ0";alg="ml-dsa-44";tag="ipattest-v1"
signature: ed=:qhKvt2+mCcqUfOI8hIOFPwR1PXw+uP9AtGp9LnAVxp+wmiam7JieKGB8kjYLuJP8lJcdc2DU5/xc5T/tYxoVCQ==:, pq=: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:
```

对应正文（为了阅读而缩进）：

```json
{
  "v": 1,
  "ip": "192.9.226.203",
  "timestamp": 1798098932,
  "nonce": "B5IEsZqJnAXwK9Cwmr7yxIdt0r2RI56UvvW_LjJaZJU",
  "mode": "hybrid"
}
```


</details>

以上历史响应仅供展示，已超出新鲜度窗口。实际验证时使用新请求的 `receipt.json`：保留 `body` 的原始字符串，检查其 SHA-256 摘要与 `digest` 一致，然后用固定公钥分别验证两种签名，并核对目标 URL、签名参数、nonce 和模式；加 `--fresh` 可检查有效期。上面的 `node tools/cli.ts verify` 会执行这些检查；只有两种签名都有效才会输出已验证正文。

下面的实验使用刚获取的 `receipt.json`：修改正文中的 IP，并重新计算摘要，但保留原签名。随后验签应失败，证明不能仅通过重新计算摘要来伪造签名正文。如果刚运行过 `classic` 示例，请重新执行上面的 `hybrid` 请求和验签命令，以更新 `N` 和收据，然后在 60 秒内运行：

```sh
node -e 'const fs = require("node:fs"), crypto = require("node:crypto"); const r = JSON.parse(fs.readFileSync("receipt.json", "utf8")); const body = JSON.parse(r.body); body.ip = body.ip === "192.0.2.1" ? "192.0.2.2" : "192.0.2.1"; r.body = JSON.stringify(body); r.digest = "sha-256=:" + crypto.createHash("sha256").update(r.body).digest("base64") + ":"; fs.writeFileSync("receipt-tampered.json", JSON.stringify(r));'
node tools/cli.ts verify "$URL" hybrid "$N" pins.json receipt-tampered.json
```

最后一条命令应报 `Invalid ed25519 signature` 并以非零状态退出。不要将改过的收据用于真实验证。

还可以只修改 `hybrid` 收据中的 ML-DSA-44 签名（`pq`），保持正文、摘要和 Ed25519 签名不变，观察双签名验证的结果。使用新鲜的 `receipt.json` 及其对应的 `URL`、`N` 和 `pins.json`，在 60 秒有效期内运行：

```sh
node -e 'const fs = require("node:fs"); const r = JSON.parse(fs.readFileSync("receipt.json", "utf8")); const changed = r.signature.replace(/(pq=:)([A-Za-z0-9+/])/, (_, prefix, c) => prefix + (c === "A" ? "B" : "A")); if (changed === r.signature) throw Error("ML-DSA-44 signature not found"); r.signature = changed; fs.writeFileSync("receipt-bad-signature.json", JSON.stringify(r));'
node tools/cli.ts verify "$URL" hybrid "$N" pins.json receipt-bad-signature.json
```

最后一条命令应报 `Invalid ml-dsa-44 signature` 并以非零状态退出；即使 Ed25519 签名仍然有效，`hybrid` 验证也不会接受被修改的 ML-DSA-44 签名。

同样，可以只修改 Ed25519 签名（`ed`），保持正文、摘要和 ML-DSA-44 签名不变。使用新鲜的 `receipt.json` 及其对应的 `URL`、`N` 和 `pins.json`，在 60 秒有效期内运行：

```sh
node -e 'const fs = require("node:fs"); const r = JSON.parse(fs.readFileSync("receipt.json", "utf8")); const changed = r.signature.replace(/(ed=:)([A-Za-z0-9+/])/, (_, prefix, c) => prefix + (c === "A" ? "B" : "A")); if (changed === r.signature) throw Error("Ed25519 signature not found"); r.signature = changed; fs.writeFileSync("receipt-bad-ed-signature.json", JSON.stringify(r));'
node tools/cli.ts verify "$URL" hybrid "$N" pins.json receipt-bad-ed-signature.json
```

最后一条命令应报 `Invalid ed25519 signature` 并以非零状态退出；即使 ML-DSA-44 签名未被修改，`hybrid` 验证也不会接受被修改的 Ed25519 签名。

## 部署

使用 Node.js 24.7+（推荐 24 最新补丁版），需要 Cloudflare 账户。首次部署前检查 wrangler.jsonc 中的名称。默认名称 ipattest，部署会更新同名 Worker。

* Windows 双击 deploy.cmd。Linux / macOS 在项目目录运行 `sh deploy.sh`。这会执行 npm ci 和 npm run deploy。首次按 Wrangler 提示在浏览器登录。如无法自动登录，先执行 `npx wrangler login`。
* 每次首次在新目录部署会自动创建独立的 .dev.vars。请安全备份。更新现有实例时务必先恢复原文件，否则会更换签名身份。勿上传 .dev.vars、调试日志或任何密钥备份。
* 使用上方按钮部署时，按下面的步骤生成 `IPATTEST_KEYS` Secret。部署页使用默认的 `npx wrangler deploy`。若平台没有提示输入 Secret，须在 Worker 设置里添加后再部署；缺失时签发接口返回 503。
* 首次上线核实实际绑定、域名、限流及日志策略。不要允许不受信任的协作者修改生产代码或自动部署配置。

### 限流

`/attest` 使用 Cloudflare Workers Rate Limiting binding，默认每个来源 IP 每 60 秒 5 次；超过限制返回 HTTP 429。限流在签名前执行，无效的签名请求也会计入。公钥接口 `/.well-known/jwks.json` 不受此限制。`/verify` 接口单独限制每个 IP 每 60 秒 30 次。可在 `wrangler.jsonc` 的 `ATTEST_RATE_LIMIT` 中调整 `limit` 和 `period`（Cloudflare 支持 10 或 60 秒），修改后重新部署。`namespace_id` 在同一 Cloudflare 账户内应与其他不需共享计数的限流绑定不同。

此限制按 Cloudflare 数据中心分别近似计数，并非严格的全球配额；共享 IP 的用户也会共用额度。请根据实际流量调整，并按需在域名前配置额外的 WAF 规则。[Cloudflare 限流文档](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

### 生成 IPATTEST_KEYS

在项目根目录运行（需要 Node.js 24.7+）：

```sh
npm run keygen
node -e "console.log(require('node:fs').readFileSync('.dev.vars', 'utf8').trim().slice('IPATTEST_KEYS='.length))"
```

第一条命令生成包含私钥的 `.dev.vars`；第二条命令输出 Secret 的完整值，复制后填入 Cloudflare 部署页的 `IPATTEST_KEYS` Secret，或在 Worker 设置中添加。输出的内容和 `.dev.vars` 都是敏感信息，请妥善保管，不要上传或分享。若 `.dev.vars` 已存在，生成命令会拒绝覆盖；更新现有实例时应继续使用并安全备份原有密钥，否则签名身份会改变。

### 保留历史公钥

`src/key-history.json` 按 `issuer` 区分发行方，线上 JWKS 会同时发布该发行方的当前和已归档公钥。更换 `IPATTEST_KEYS` 之前，先通过独立渠道核实发行方，再归档当前公钥：

```sh
npm run archive-keys -- https://ipa.amiya.eu.org
```

检查、提交并部署更新后的档案，**然后再轮换密钥**；以后每次轮换都应重复此步骤。档案只含公钥，不含签名私钥。请另外保存可信历史公钥 ID；证明包中附带的公钥或线上下载的公钥不能自动视为可信。其他部署应配置自己的发行方和档案；随仓库附带的档案只对匹配的发行方地址发布。网页和 CLI 按被签名的公钥 ID 选择历史公钥。

## 本地测试

修改 `src/browser-verify.ts` 后，运行 `npm run build:client` 并提交生成的 `src/client-bundle.ts`。

```sh
npm ci
npm test
npm run bench
npm run dry
npm run dev
```

dev 使用 Miniflare 本机随机端口，每次启动生成临时密钥，限流阈值与部署默认值相同。基准测试会临时提高本地限流阈值，以完成所有采样。保持服务运行，另开终端，填入刚才输出的完整地址。生产环境使用 HTTPS。

```sh
URL=http://127.0.0.1:PORT
curl -fsS "$URL/.well-known/jwks.json" > pins.json
N=$(node tools/cli.ts nonce)
MODE=hybrid
node tools/cli.ts request "$URL" "$MODE" "$N" > receipt.json
node tools/cli.ts verify "$URL" "$MODE" "$N" pins.json receipt.json
curl -i -H "$(node tools/cli.ts header - "$MODE" "$N")" "$URL/attest"
```

最后一行仅展示原始 HTTP 格式。真实业务每次使用不同挑战。可选 classic、quantum、hybrid。下载 JWKS 仅用于演示首次信任。生产验证者需独立核实公钥并固定对应域名，不能使用申请者提交的密钥。离线验签不会联网，也不会记住用过的挑战。业务系统必须原子地消费 nonce 并检查有效期。收据含明文 IP，请限制分发。

## 协议 v1

新收据还会包含 Cloudflare 请求元数据 `asn`、`asOrganization`（网络组织）、`country`（国家代码）和 `colo`（Cloudflare 节点）。字段不可用或不符合格式时为 `null`；不含这些字段的旧版 v1 收据仍可验证。国家是基于 IP 的估计，`colo` 是处理请求的 Cloudflare 数据中心，并非用户所在地。这些字段都包含在签名正文中。读取字段不需要额外调用地理位置 API，但仍受 Workers 请求量、CPU 和项目现有接口限流约束。参见 [Cloudflare 请求元数据](https://developers.cloudflare.com/workers/runtime-apis/request/)和 [Workers 限制](https://developers.cloudflare.com/workers/platform/limits/)。

* `GET /attest` 不接受查询参数；必需的 `Accept-Signature` 使用 `src/profile.ts` 生成的严格规范子集。nonce 为 22–86 个不带填充的 base64url 字符，至少包含 128 位新鲜随机性。不支持的输入返回 400，不会静默降级。
* `classic` 要求 Ed25519，`quantum` 要求空上下文的纯 ML-DSA-44，`hybrid` 要求对同一正文、挑战、目标和时间的两种签名。验证器检查原始正文及规范头部；通用 RFC 9421 实现可能接受其他表示形式。
* 签名覆盖 RFC 9421 的 `@status`、`content-digest` 和 `@target-uri`;req，摘要使用 RFC 9530 SHA-256。`created` 为服务器 Unix 时间，`expires` 比它晚 60 秒，tag 为 `ipattest-v1`；启用 `--fresh` 时允许最多 5 秒未来时钟偏差。CLI 只接受 200 响应。每种算法使用一个密钥，key ID 是 DER SubjectPublicKeyInfo 的 SHA-256 base64url 指纹，JWKS 使用 OKP 和 AKP。
* `GET /.well-known/jwks.json` 发布公钥。必须独立核实并固定公钥；轮换时需经认证更新，且保留旧公钥直到旧收据过期。示例验证器使用一组固定公钥。
* 仅部署在可信的 Cloudflare 入口。使用 `CF-Connecting-IP` 作为观测地址，忽略 `X-Forwarded-For`，并尽力拒绝 `CF-Worker` 和已记录的跨区哨兵地址。避免同区子请求、不可信路由和 Pseudo IPv4 覆盖；这些检查不能证明直接的终端用户连接。请单独测试真实入口，本地地址可能是回环地址。
* 运营者可以签发虚假观测。签名不证明 IP 所有权、身份、独占控制、地理位置、持续访问或 Cloudflare 背书。代理和 NAT 会影响观测地址，挑战值和时间戳可能被关联。应用不使用 IP 数据库且不记录请求；平台及上游的日志策略另行适用。此参考实现未经安全审计。

## 性能测量

参见 [BENCHMARK.md](BENCHMARK.md) 和 [bench.json](bench.json)。基准测试使用 Node 24 和锁定的依赖，无需 Cloudflare 账户。

## 参考资料

[HTTP Message Signatures](https://www.rfc-editor.org/rfc/rfc9421) · [Digest Fields](https://www.rfc-editor.org/rfc/rfc9530) · [ML-DSA HTTP signatures](https://c2sp.org/httpsig-pq@v1.0.1) · [Workers Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/) · [Deploy buttons](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

Apache-2.0
