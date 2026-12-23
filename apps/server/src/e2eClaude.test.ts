// @ts-nocheck -- throwaway e2e proof
import * as CP from "node:child_process";
import * as FS from "node:fs";
import * as OS from "node:os";
import * as P from "node:path";
import { expect, it } from "vite-plus/test";
import { cli, freePort, out, sleep } from "./e2eSrv.ts";
import * as D from "./e2eDesk.ts";

const target = P.join(import.meta.dirname, "provider/Drivers/ClaudeDriver.ts");
const STUB = `import FS from "node:fs"; import RL from "node:readline"; import P from "node:path";
if (process.argv.includes("--version")) { console.log("2.1.219 (Claude Code)"); process.exit(0); }
const dir = process.env.E2E_STUB_DIR; const send = (id, response) => process.stdout.write(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: id, response } }) + "\\n");
const rl = RL.createInterface({ input: process.stdin });
rl.on("line", (l) => { let m; try { m = JSON.parse(l); } catch { return; } if (m.type !== "control_request") return; const s = m.request?.subtype;
  if (s === "get_usage") { const u = JSON.parse(FS.readFileSync(P.join(dir, "usage.json"), "utf8")); FS.appendFileSync(P.join(dir, "reads.log"), Date.now() + " " + u.five + "\\n"); return send(m.request_id, { session: {}, subscription_type: "max", rate_limits_available: true, rate_limits: { five_hour: { utilization: u.five, resets_at: new Date(Date.now() + 9e6).toISOString() }, seven_day: { utilization: u.week, resets_at: new Date(Date.now() + 2e8).toISOString() } } }); }
  if (s === "get_settings") return send(m.request_id, { effective: {}, sources: [] });
  if (s === "initialize") return send(m.request_id, { commands: [], agents: [], models: [], output_style: "default", available_output_styles: ["default"], account: { email: "test@example.com", subscriptionType: "max", tokenSource: "oauth" } }); });
const k = setInterval(() => {}, 1000); rl.on("close", () => { clearInterval(k); process.exit(0); });`;

const pct = (s) => [...s.matchAll(/(\d+)\s?%/g)].map((m) => m[1]).slice(0, 4).join("/");

async function run(label, distDir, desktopApp, settings = {}) {
  const root = FS.mkdtempSync(P.join(OS.tmpdir(), `e2e-cl-${label}-`)), home = P.join(root, "home"), stub = P.join(root, "stub"); FS.mkdirSync(P.join(home, "userdata"), { recursive: true }); FS.mkdirSync(stub);
  FS.writeFileSync(P.join(stub, "stub.mjs"), STUB); FS.writeFileSync(P.join(stub, "usage.json"), '{"five":12,"week":31}');
  // A real claude.exe, as the native Windows install has: a small launcher around the stub.
  FS.writeFileSync(P.join(stub, "c.cs"), `using System; using System.Diagnostics; class C { static string Q(string a) { return "\\"" + a.Replace("\\\\\\"", "\\\\\\\\\\"").Replace("\\"", "\\\\\\"") + "\\""; } static int Main(string[] a) { var s = "\\"${P.join(stub, "stub.mjs").replaceAll("\\", "\\\\")}\\""; foreach (var x in a) s += " " + Q(x); var p = Process.Start(new ProcessStartInfo(@"${process.execPath}", s) { UseShellExecute = false }); p.WaitForExit(); return p.ExitCode; } }`);
  D.sh("C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe", ["/nologo", `/out:${P.join(stub, "claude.exe")}`, P.join(stub, "c.cs")]);
  const conf = { ...settings, providerInstances: { claudeAgent: { driver: "claudeAgent", enabled: true, config: { binaryPath: P.join(stub, "claude.exe") } } } };
  const env = { E2E_STUB_DIR: stub, CLAUDE_CONFIG_DIR: P.join(root, "claude") };
  const reads = () => (FS.existsSync(P.join(stub, "reads.log")) ? FS.readFileSync(P.join(stub, "reads.log"), "utf8").trim().split("\n").map((l) => l.split(" ").map(Number)) : []);
  let page, close, t0 = Date.now(), text = "";
  if (desktopApp) { const a = await D.launch(root, conf, env); page = a.page; close = a.close; await a.onboarded(); await a.go("#/"); }
  else {
    FS.writeFileSync(P.join(home, "userdata", "settings.json"), JSON.stringify(conf));
    const port = await freePort(), origin = `http://127.0.0.1:${port}`;
    const c = CP.spawn(process.execPath, [P.join(distDir, "bin.mjs"), "--base-dir", home, "--host", "127.0.0.1", "--port", String(port), "--no-browser"], { env: D.cleanEnv(env), cwd: root, stdio: ["ignore", "pipe", "pipe"] }); c.stdout.on("data", (d) => (text += d)); c.stderr.on("data", (d) => (text += d));
    for (let i = 0; ; i++) { if (c.exitCode !== null || i > 240) throw new Error(`${label} no server ${text.slice(-1500)}`); try { if ((await fetch(`${origin}/.well-known/t3/environment`)).ok) break; } catch {} await sleep(250); }
    const p = await cli(home, ["auth", "pairing", "create", "--base-url", origin, "--json"]); const url = (p.stdout.match(/https?:\/\/[^"\s]+/g) ?? []).find((u) => /pair|token|#/.test(u)); if (!url) throw new Error(`pairing ${p.stdout.slice(0, 300).replace(/[A-Z0-9]{8,}/g, "***")} ${p.stderr.slice(0, 300)}`);
    const b = await D.pw().chromium.launch({ channel: "msedge", headless: true }); page = await b.newPage({ viewport: { width: 1280, height: 800 } }); await page.goto(url);
    close = async () => { await b.close().catch(() => {}); CP.spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"]); };
  }
  try {
    for (let i = 0; reads().length === 0; i++) { if (i > 240) throw new Error(`${label} never read usage ${text.slice(-1500)}`); await sleep(250); }
    const first = reads()[0][0]; await sleep(3000); FS.writeFileSync(P.join(stub, "usage.json"), '{"five":17,"week":33}');
    const limits = async (when) => { const r = await cli(home, ["usage", "limits"]); const v = pct(r.stdout); out(`${label} ${when} (+${Math.round((Date.now() - first) / 1000)} s): cli shows ${v || r.stdout.slice(0, 200) + r.stderr.slice(0, 200)}; usage reads ${JSON.stringify(reads().map(([t, v]) => `+${Math.round((t - first) / 1000)}s=${v}`))}`); return v; };
    const a = await limits("at start");
    await sleep(Math.max(0, first + 330_000 - Date.now()));
    const n5 = reads().length; const b = await limits("after the first scheduled check");
    if (!page.url().includes("draft")) await page.keyboard.press("Control+Shift+O").catch(() => {});
    await sleep(1500);
    const box = page.locator('[contenteditable="true"]').first();
    if (await box.count()) { await box.click().catch(() => {}); await page.keyboard.type("/usage-limits"); await sleep(1200); await page.keyboard.press("Enter"); await sleep(2500); }
    out(`${label} window: ${JSON.stringify((await page.locator("body").innerText()).split("\n").filter((l) => /%|left|session|weekly/i.test(l)).slice(0, 10))}`);
    await D.png(`claude-${label}`, await page.screenshot());
    return { a, b, n5, done: async () => { await sleep(Math.max(0, first + 630_000 - Date.now())); return limits("after the second scheduled check"); } , close };
  } catch (e) { await D.png(`claude-${label}-error`, await page.screenshot().catch(() => Buffer.alloc(0))); await close(); throw e; }
}

it("Claude limits at the first health check on Windows", async () => {
  D.os();
  const head = FS.readFileSync(target), dist = P.join(D.server, "dist"), db = P.join(D.server, "dist-base");
  FS.copyFileSync(`${target}.base`, target); D.build("base"); FS.cpSync(dist, db, { recursive: true }); FS.writeFileSync(target, head); D.build("head");
  const all = await Promise.allSettled([run("base", db, false), run("head", dist, false), run("head-desktop", dist, true), run("head-performance", dist, false, { backgroundActivity: { schemaVersion: 1, profile: "performance", overrides: {} } })]);
  all.forEach((r, i) => r.status === "rejected" && out(`run ${i} failed: ${String(r.reason.stack).slice(0, 900)}`));
  const v = all.map((r) => r.value);
  if (v[0]) await v[0].done();
  for (const r of v) await r?.close();
  expect(v[0].n5).toBe(1); expect(v[1].n5).toBe(2); expect(v[2].n5).toBe(2); expect(v[3].n5).toBe(2);
  expect(v[0].b).toBe(v[0].a); expect(v[1].b).not.toBe(v[1].a);
}, 1_800_000);
