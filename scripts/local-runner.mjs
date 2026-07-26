import { spawn } from "node:child_process";

const children = new Set();
let stopping = false;

async function isReady(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1200) });
    return response.ok;
  } catch {
    return false;
  }
}

function start(command, args) {
  const child = spawn(command, args, {
    cwd: process.cwd(),
    env: process.env,
    stdio: "inherit",
    windowsHide: true,
  });
  children.add(child);
  child.once("exit", (code) => {
    children.delete(child);
    if (!stopping && code && code !== 0) {
      console.error(`[Miwen] A local service stopped with error code ${code}.`);
      stop(code);
    }
  });
  return child;
}

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => process.exit(code), 350).unref();
}

const dataReady = await isReady("http://127.0.0.1:41766/health");
const webReady = await isReady("http://127.0.0.1:41757/");

if (!dataReady) start(process.execPath, ["scripts/local-data-service.mjs"]);
else console.log("[Miwen] Reusing the local data service on port 41766.");

if (!webReady) {
  start(process.execPath, ["node_modules/vinext/dist/cli.js", "dev", "--hostname", "127.0.0.1", "--port", "41757"]);
} else {
  console.log("[Miwen] Reusing the web app on port 41757.");
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
setInterval(() => {}, 60_000);
