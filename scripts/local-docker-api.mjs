import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";

const configDir = process.env.LOCAL_CONFIG_DIR ?? "/run/local-config";
process.env.SUPABASE_SERVICE_ROLE_KEY = (await readFile(`${configDir}/service-role-key`, "utf8")).trim();

const server = spawn("yarn", ["start"], { stdio: "inherit", env: process.env });
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.kill(signal));
}
server.on("error", (error) => {
  console.error("[local] Failed to start API:", error);
  process.exitCode = 1;
});
server.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
