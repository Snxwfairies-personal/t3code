// @ts-nocheck -- throwaway e2e proof
import * as CP from "node:child_process";
import * as FS from "node:fs";
import * as Module from "node:module";
import * as OS from "node:os";
import * as P from "node:path";
import * as NodeWS from "@effect/platform-node/NodeWS";
import { ORCHESTRATION_PROTOCOL_VERSION, WsRpcGroup } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";
import { expect, it } from "vite-plus/test";
import { out, sleep, freePort } from "./e2eSrv.ts";
import * as D from "./e2eDesk.ts";

const target = P.join(import.meta.dirname, "resourceTelemetry/windowsFixedDrives.ts");
const dist = P.join(D.server, "dist"), dists = { base: P.join(D.server, "dist-base"), head: P.join(D.server, "dist-head") };

async function resources(home, origin, times, gap) {
  const issued = D.deskCli(home, ["auth", "session", "issue", "--token-only"]); if (issued.status !== 0) throw new Error(issued.stderr);
  const ticket = (await (await fetch(`${origin}/api/auth/websocket-ticket`, { method: "POST", headers: { authorization: `Bearer ${issued.stdout.trim()}` } })).json()).ticket;
  return Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const protocol = yield* Layer.build(RpcClient.layerProtocolSocket().pipe(
      Layer.provide(Socket.layerWebSocket(`${origin.replace(/^http/, "ws")}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}&wsTicket=${encodeURIComponent(ticket)}`)),
      Layer.provide(RpcSerialization.layerJson), Layer.provide(NodeWS.layerWebSocketConstructor)));
    const rpc = yield* RpcClient.make(WsRpcGroup).pipe(Effect.provideContext(protocol));
    const seen = [];
    for (let i = 0; i < times; i++) { const r = yield* rpc["server.getHostResources"]({}).pipe(Effect.timeout("6 seconds")); seen.push((r.disks ?? []).map((d) => `${d.mount ?? d.path ?? ""}${d.label ? ` (${d.label})` : ""}`)); if (i < times - 1) yield* Effect.sleep(gap); }
    return seen;
  })));
}

// The desktop's backend process as the app starts it: Electron in node mode on the built bin.mjs.
async function backend(label, delay) {
  const root = FS.mkdtempSync(P.join(OS.tmpdir(), "e2e-drv-")), home = P.join(root, "home"); FS.mkdirSync(home);
  const port = await freePort(); let text = "";
  const c = CP.spawn(D.electronExe(), [P.join(dists[label], "bin.mjs"), "--base-dir", home, "--host", "127.0.0.1", "--port", String(port), "--no-browser"], { env: D.cleanEnv({ ELECTRON_RUN_AS_NODE: "1", ...(delay ? { E2E_KOFFI_DELAY: String(delay) } : {}) }), cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  c.stdout.on("data", (d) => (text += d)); c.stderr.on("data", (d) => (text += d));
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) { if (c.exitCode !== null || i > 240) throw new Error(`no server ${text.slice(-1500)}`); try { if ((await fetch(`${origin}/.well-known/t3/environment`)).ok) break; } catch {} await sleep(250); }
  let disks, error;
  try { disks = await Promise.race([resources(home, origin, 2, delay ? "5 seconds" : "500 millis"), new Promise((_, no) => c.once("exit", () => no(new Error("server exited"))))]); } catch (e) { error = String(e.message ?? e).slice(0, 120); }
  await sleep(500);
  const alive = c.exitCode === null;
  const r = { delay: delay ?? 0, alive, exit: c.exitCode, fatal: text.match(/FATAL ERROR[^\n]*/)?.[0] ?? null, disks, error };
  if (alive) { const gone = new Promise((r) => c.once("exit", r)); CP.spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"]); await gone; }
  return r;
}

it("a slow koffi start does not take the Windows server down", async () => {
  D.os();
  const head = FS.readFileSync(target);
  FS.copyFileSync(`${target}.base`, target); D.build("base"); FS.cpSync(dist, dists.base, { recursive: true });
  FS.writeFileSync(target, head); D.build("head"); FS.cpSync(dist, dists.head, { recursive: true });
  // Stand-in for a slow first load (scanner, cold disk): koffi's own entry waits before it loads its native part. Workers only.
  const koffi = Module.createRequire(P.join(D.server, "package.json")).resolve("koffi"); const src = FS.readFileSync(koffi, "utf8");
  const wait = "if (!require('node:worker_threads').isMainThread && process.env.E2E_KOFFI_DELAY) { const e = Date.now() + Number(process.env.E2E_KOFFI_DELAY); while (Date.now() < e); }\n";
  FS.rmSync(koffi); FS.writeFileSync(koffi, src.startsWith("#!") ? src.replace("\n", `\n${wait}`) : wait + src); out(`koffi entry ${P.basename(koffi)}`);
  const res = { base: [], head: [] };
  for (const label of ["base", "head"]) { const r = await backend(label); res[label].push(r); out(`${label} no delay: ${JSON.stringify(r)}`); }
  const hits = [];
  for (let d = 1840; d <= 2010 && hits.length < 3; d += 10) { const r = await backend("base", d); res.base.push(r); out(`base ${JSON.stringify(r)}`); if (!r.alive) hits.push(d); }
  const at = [...hits, ...hits, 1880, 1900, 1920, 1940, 1950, 1960, 1970, 1980, 1990, 2000, 2500];
  for (const d of at) { const r = await backend("head", d); res.head.push(r); out(`head ${JSON.stringify(r)}`); }
  out(`base crashed at ${JSON.stringify(hits)}; head crashed ${res.head.filter((r) => !r.alive).length} of ${res.head.length}`);
  // The whole desktop app.
  for (const label of ["base", "head"]) {
    FS.rmSync(dist, { recursive: true, force: true }); FS.cpSync(dists[label], dist, { recursive: true });
    const root = FS.mkdtempSync(P.join(OS.tmpdir(), `e2e-dd-${label}-`)), proj = P.join(root, "acme"); FS.mkdirSync(proj); CP.spawnSync("git", ["init", "-q"], { cwd: proj });
    const a = await D.launch(root, { providerInstances: D.acp() }, { E2E_KOFFI_DELAY: String(hits[0] ?? 1960) });
    try {
      const before = a.state().pid; const id = await D.startThread(a.home, proj, "Check the disks");
      await a.onboarded(); await a.go(`#/${a.environmentId}/${id}`); await sleep(2000);
      let disks; try { disks = await resources(a.home, a.state().origin, 2, "5 seconds"); } catch (e) { disks = String(e.message ?? e).slice(0, 160); }
      await sleep(6000);
      const after = a.state().pid;
      out(`${label} desktop: backend pid kept ${before === after} disks ${JSON.stringify(disks)}`);
      const details = a.page.locator('button[aria-label*="details" i]').first(); if (await details.count()) { await details.click().catch(() => {}); await sleep(4000); }
      out(`${label} desktop panel: ${JSON.stringify((await a.page.locator("#thread-details-machine-load-heading, [data-thread-details-compact-rows]").allInnerTexts()).join(" | ").replace(/\s+/g, " ").slice(0, 300))}`);
      await png(`drives-${label}`, await a.page.screenshot());
      if (label === "head") expect(before).toBe(after);
    } finally { await a.close(); }
  }
  expect(res.head.every((r) => r.alive)).toBe(true); expect(res.head[0].disks.at(-1).length).toBeGreaterThan(0);
}, 2_300_000);
const png = D.png;
