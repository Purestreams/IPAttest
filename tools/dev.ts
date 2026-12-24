import { local } from "./runtime.ts";
const worker = local();
console.log((await worker.ready).origin);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, async () => {
    await worker.dispose();
    process.exit(0);
  });
