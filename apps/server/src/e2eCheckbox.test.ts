// @ts-nocheck -- throwaway e2e proof
import * as CP from "node:child_process";
import * as FS from "node:fs";
import * as OS from "node:os";
import * as P from "node:path";
import { BUILT_IN_THEMES } from "@t3tools/shared/themePalettes";
import { expect, it } from "vite-plus/test";
import { out, sleep } from "./e2eSrv.ts";
import * as D from "./e2eDesk.ts";
const target = P.join(D.repo, "apps/web/src/components/ui/checkbox.tsx"), panel = P.join(D.repo, "apps/web/src/components/chat/ComposerPendingUserInputPanel.tsx"), at = (n) => P.join(import.meta.dirname, n);
const measure = (page) => page.evaluate(() => {
  const c = document.createElement("canvas"); c.width = c.height = 1; const g = c.getContext("2d", { willReadFrequently: true });
  const paint = (cols) => { g.clearRect(0, 0, 1, 1); for (const x of cols) { g.fillStyle = x; g.fillRect(0, 0, 1, 1); } return [...g.getImageData(0, 0, 1, 1).data]; };
  const lum = (p) => { const [r, gr, b] = p.slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * gr + 0.0722 * b; };
  return [...document.querySelectorAll('[data-slot="checkbox"]')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => { const s = getComputedStyle(e); const under = []; for (let p = e.parentElement; p; p = p.parentElement) under.unshift(getComputedStyle(p).backgroundColor); const bg = paint(under), edge = paint([...under, s.backgroundColor, s.borderTopColor]); const a = lum(bg), b = lum(edge); return { state: e.hasAttribute("data-checked") ? "checked" : e.hasAttribute("data-indeterminate") ? "mixed" : "unchecked", disabled: e.hasAttribute("data-disabled"), border: s.borderTopColor, opacity: s.opacity, ratio: +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2) }; });
});
const custom = { ...BUILT_IN_THEMES[0], id: "e2e-custom", label: "E2E custom", colors: { ...BUILT_IN_THEMES[0].colors, canvas: "#fdf6e3", surface: "#fdf6e3", text: "#586e75", input: "#eee8d5" }, variants: { dark: { ...BUILT_IN_THEMES[0].variants.dark, canvas: "#002b36", surface: "#002b36", text: "#93a1a1", input: "#073642" } } };
async function walk(label, exe) {
  const root = FS.mkdtempSync(P.join(OS.tmpdir(), `e2e-cb-${label}-`)), cc = P.join(root, "claude"); const res = { themes: {} };
  for (const n of ["acme-web", "local-drafts", "scratch-pad", "quick-scripts"]) { const dir = P.join(root, "work", n); FS.mkdirSync(dir, { recursive: true }); if (n === "acme-web") { CP.spawnSync("git", ["init", "-q"], { cwd: dir }); CP.spawnSync("git", ["remote", "add", "origin", "https://github.com/acme/acme-web.git"], { cwd: dir }); } const id = crypto.randomUUID(), pd = P.join(cc, "projects", dir.replace(/[^a-zA-Z0-9]/g, "-")); FS.mkdirSync(pd, { recursive: true }); const ts = new Date(Date.now() - 3600_000).toISOString(); FS.writeFileSync(P.join(pd, `${id}.jsonl`), [{ type: "user", uuid: crypto.randomUUID(), parentUuid: null, sessionId: id, cwd: dir, timestamp: ts, version: "2.1.219", message: { role: "user", content: `Work on ${n}` } }, { type: "assistant", uuid: crypto.randomUUID(), sessionId: id, cwd: dir, timestamp: ts, version: "2.1.219", message: { role: "assistant", model: "claude-opus-5-6", content: [{ type: "text", text: "Done." }] } }].map((x) => JSON.stringify(x)).join("\n") + "\n"); }
  const a = await D.launch(root, { providerInstances: D.acp() }, { CLAUDE_CONFIG_DIR: cc }, exe); const { page } = a;
  try {
    const welcome = async () => { await a.go("#/settings/about"); await a.go(`#/welcome#projects:${a.environmentId}`); for (let i = 0; i < 40; i++) { if ((await measure(page)).length > 1) break; if (i === 12) { const f = page.getByRole("button", { name: /find my projects/i }); if (await f.count()) await f.first().click().catch(() => {}); } await sleep(500); } const o = page.getByRole("button", { name: /Other folders/ }); if ((await o.count()) && (await o.first().getAttribute("aria-expanded")) !== "true") await o.first().click().catch(() => {}); await sleep(600); };
    const themes = exe ? [["default", null]] : [["default", null], ...BUILT_IN_THEMES.map((t) => [t.id, t.id]), ["custom", "e2e-custom"]];
    for (const [name, id] of themes) for (const mode of ["dark", "light"]) {
      await page.evaluate(([id, mode, c]) => { localStorage.setItem("t3code:themes:v1", JSON.stringify([c])); if (id) localStorage.setItem("t3code:theme", id); else localStorage.setItem("t3code:theme", mode); localStorage.setItem("t3code:theme-follow-system", "false"); localStorage.setItem("t3code:theme-appearance-mode", mode); }, [id, mode, custom]);
      await page.reload(); await sleep(1500); await welcome();
      let m = await measure(page); if (!m.some((x) => x.state === "unchecked")) { const c = page.locator('[data-slot="checkbox"][data-checked]').last(); if (await c.count()) await c.click().catch(() => {}); await sleep(400); m = await measure(page); }
      const un = m.filter((x) => x.state !== "checked"); res.themes[`${name}-${mode}`] = Math.min(...un.map((x) => x.ratio));
      out(`${label} ${name} ${mode} id=${await page.evaluate(() => document.documentElement.dataset.themeId ?? "none")}: ${m.length} boxes, unchecked/mixed ${un.length}, lowest contrast ${res.themes[`${name}-${mode}`]}, border ${un[0]?.border}`);
      if (["default", "ocean", "custom"].includes(name)) await D.png(`cb-${label}-${name}-${mode}`, await page.screenshot());
    }
    // toggling still works
    const last = page.locator('[data-slot="checkbox"]').last(); const st = []; for (let i = 0; i < 3; i++) { st.push(await last.getAttribute("aria-checked")); await last.click(); await sleep(250); } out(`${label} toggle ${st.join(" > ")}`); res.toggle = st;
    // invalid look on a real, unchecked box
    await page.evaluate(() => { const e = [...document.querySelectorAll('[data-slot="checkbox"]')].findLast((x) => x.hasAttribute("data-unchecked")); e?.setAttribute("aria-invalid", "true"); }); await sleep(300);
    res.invalid = (await page.evaluate(() => { const e = document.querySelector('[data-slot="checkbox"][aria-invalid="true"]'); return e && getComputedStyle(e).borderTopColor; })); out(`${label} invalid border ${res.invalid}`);
    // another place: Settings > Tools, the Secret box of an MCP server variable, then the disabled one of a saved server
    if (!exe) try {
      await a.onboarded(); await page.evaluate(() => { localStorage.setItem("t3code:theme", "dark"); localStorage.setItem("t3code:theme-appearance-mode", "dark"); }); await page.reload(); await sleep(2500); await a.go("#/settings/tools");
      await page.getByRole("button", { name: /add (mcp )?server|^add$/i }).first().click({ timeout: 8000 }); await sleep(800);
      const dlg = page.getByRole("dialog"); await dlg.getByRole("textbox").nth(0).fill("demo"); await dlg.getByRole("textbox").nth(1).fill("node"); await dlg.getByRole("button", { name: /add variable/i }).click(); await sleep(400);
      const sec = dlg.locator('[data-slot="checkbox"]').first(); if ((await sec.getAttribute("aria-checked")) === "true") { await sec.click(); await sleep(300); }
      out(`${label} mcp Secret unchecked: ${JSON.stringify((await measure(page)).at(-1))}`); await D.png(`cb-${label}-mcp`, await page.screenshot());
      await sec.click(); await dlg.getByRole("textbox").nth(3).fill("DEMO_KEY"); await dlg.locator('input[type="password"]').first().fill("x1"); await dlg.getByRole("button", { name: /^(add|save)( server)?$/i }).last().click(); await sleep(2500);
      const edit = page.getByRole("button", { name: /edit.*demo|demo.*edit|^edit/i }).first(); if (await edit.count()) await edit.click(); else await page.getByText("demo", { exact: true }).first().click(); await sleep(1200);
      res.disabled = (await measure(page)).at(-1); out(`${label} mcp Secret of a saved server: ${JSON.stringify(res.disabled)}`); await D.png(`cb-${label}-disabled`, await page.screenshot());
    } catch (e) { out(`${label} mcp walk stopped: ${String(e.message).slice(0, 400)}`); await D.png(`cb-${label}-mcp-error`, await page.screenshot()); }
  } finally { await a.close(); }
  return res;
}
it("checkbox borders in the Windows desktop app", async () => {
  D.os(); const head = [FS.readFileSync(target), FS.readFileSync(panel)];
  FS.writeFileSync(target, FS.readFileSync(at("e2eCheckboxBase.txt"))); FS.writeFileSync(panel, FS.readFileSync(at("e2ePanelBase.txt"))); D.build("base"); const b = await walk("base");
  FS.writeFileSync(target, head[0]); FS.writeFileSync(panel, head[1]); D.build("head"); const h = await walk("head");
  for (const [k, v] of Object.entries(h.themes)) expect(v, k).toBeGreaterThan(Math.max(b.themes[k], 2.5));
  try {
    const t = Date.now(), o = P.join(OS.tmpdir(), "e2e-pack"); D.sh(process.execPath, ["scripts/build-desktop-artifact.ts", "--platform", "win", "--target", "dir", "--arch", "x64", "--skip-build", "--keep-stage", "--output-dir", o, "--verbose"], { env: D.cleanEnv(), timeout: 1_200_000 });
    let exe; for (const base of [o, OS.tmpdir()]) { exe = FS.readdirSync(base, { recursive: true }).map(String).find((f) => /win-unpacked[\\/]T3 Code[^\\/]*\.exe$/i.test(f)); if (exe) { exe = P.join(base, exe); break; } }
    out(`packaged in ${Math.round((Date.now() - t) / 1000)} s: ${exe ? P.basename(exe) : "no exe"}`); if (exe) { const p = await walk("packaged", exe); out(`packaged ${JSON.stringify(p.themes)}`); }
  } catch (e) { out(`packaged build stopped: ${String(e.message).slice(-1800)}`); }
  expect(h.invalid).toBe(b.invalid);
}, 2_400_000);
