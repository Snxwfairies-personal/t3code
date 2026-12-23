// @ts-nocheck -- throwaway e2e proof
import * as CP from "node:child_process";
import * as FS from "node:fs";
import * as OS from "node:os";
import * as P from "node:path";
import * as Zlib from "node:zlib";
import { expect, it } from "vite-plus/test";
import { out, sleep } from "./e2eSrv.ts";
import * as D from "./e2eDesk.ts";
const target = P.join(D.repo, "apps/web/src/components/files/office/word-glyphs.ts"), baseFile = P.join(import.meta.dirname, "e2eWordBase.txt");
const zip = (files) => { const parts = [], dir = []; let off = 0; for (const [n, s] of Object.entries(files)) { const name = Buffer.from(n), d = Buffer.from(s), crc = Zlib.crc32(d); const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(name.length, 26); const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42); parts.push(h, name, d); dir.push(c, name); off += 30 + name.length + d.length; } const cd = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(dir.length / 2, 8); e.writeUInt16LE(dir.length / 2, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16); return Buffer.concat([...parts, cd, e]); };
const K = "\u20E3", Q = "\uFE0F\u20E3", T = "\uFE0E\u20E3";
const lines = [["Calibri", `1${K} 2${K} 9${K} 0${K} #${K} *${K}`], ["Calibri", `1${Q} 2${Q} 9${Q} 0${Q} #${Q} *${Q}`], ["Calibri", `12${K} 1${K}2${K}`], ["Calibri", `1${T} 2${T} #${T}`], ["Calibri", "1\u{1F44D} 1 2 12"], ["Arial", `1${K} #${K} / 1${Q} #${Q}`], ["Times New Roman", `1${K} #${K} / 1${Q} #${Q}`], ["Georgia", `1${K} #${K} / 1${Q} #${Q}`]];
const docx = () => zip({ "[Content_Types].xml": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>', "_rels/.rels": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>', "word/document.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${lines.map(([f, t]) => { const r = `<w:rPr><w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}"/><w:sz w:val="64"/></w:rPr>`; return `<w:p><w:r>${r}<w:t xml:space="preserve">${t}</w:t></w:r></w:p>`; }).join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr></w:body></w:document>` });
it("keycaps in Word previews in the Windows desktop app", async () => {
  D.os(); const head = FS.readFileSync(target);
  for (const label of ["base", "head"]) {
    FS.writeFileSync(target, label === "base" ? FS.readFileSync(baseFile) : head); D.build(label);
    const root = FS.mkdtempSync(P.join(OS.tmpdir(), `e2e-w-${label}-`)), proj = P.join(root, "acme"); FS.mkdirSync(proj); CP.spawnSync("git", ["init", "-q"], { cwd: proj });
    const file = P.join(proj, "keycaps.docx"); FS.writeFileSync(file, docx()); const md = P.join(root, "reply.md"); FS.writeFileSync(md, `The file is [keycaps.docx](${file.replaceAll("\\", "/")}).\n`);
    const a = await D.launch(root, { providerInstances: D.acp(md) });
    try {
      const id = await D.startThread(a.home, proj, "Make the document"); await a.onboarded(); await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1500, 1000)); await a.go(`#/${a.environmentId}/${id}`);
      const link = a.page.locator(".chat-markdown a, .chat-markdown button").filter({ hasText: "keycaps.docx" }).first();
      try { await link.waitFor({ timeout: 30_000 }); await link.click(); await a.page.locator("canvas").first().waitFor({ timeout: 40_000 }); } catch (e) { await D.png(`word-${label}-error`, await a.page.screenshot()); throw e; }
      await sleep(5000);
      out(`${label} fonts: ${JSON.stringify(await a.page.evaluate(() => ({ emoji: document.fonts.check('20px "Segoe UI Emoji"'), dpr: devicePixelRatio })))}`);
      await D.png(`word-${label}-window`, await a.page.screenshot());
      const c = await a.page.locator("canvas").all(); let best = c[0], area = 0; for (const x of c) { const b = await x.boundingBox(); if (b && b.width * b.height > area) { area = b.width * b.height; best = x; } }
      await D.png(`word-${label}-page`, await best.screenshot());
      expect(area).toBeGreaterThan(10_000);
    } finally { await a.close(); }
  }
}, 1_500_000);
