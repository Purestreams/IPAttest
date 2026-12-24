import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const remote =
  process.argv[2] ||
  execFileSync("git", ["remote", "get-url", "origin"], {
    encoding: "utf8",
  }).trim();
const repo = remote
  .replace(/^git@github.com:/, "https://github.com/")
  .replace(/\.git$/, "");
if (!/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[\w.-]+$/.test(repo))
  throw Error("Provide https://github.com/OWNER/REPO");
const url = "https://deploy.workers.cloudflare.com/?url=" + repo;
const button =
  "[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](" +
  url +
  ")";
const readme = readFileSync("README.md", "utf8");
writeFileSync(
  "README.md",
  readme.replace(
    /<!-- deploy -->[\s\S]*?<!-- end -->/,
    "<!-- deploy -->\n" + button + "\n<!-- end -->",
  ),
);
console.log(url);
