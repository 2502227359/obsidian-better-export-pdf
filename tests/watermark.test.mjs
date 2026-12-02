import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import esbuild from "esbuild";
import { PDFArray, PDFDocument, PDFName, decodePDFRawStream } from "pdf-lib";

const require = createRequire(import.meta.url);

function loadTsModule(relPath) {
  const result = esbuild.buildSync({
    entryPoints: [path.resolve(process.cwd(), relPath)],
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    external: ["pdf-lib"],
  });
  const code = result.outputFiles[0].text;
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", code);
  fn(mod.exports, require, mod);
  return mod.exports;
}

const wm = loadTsModule("src/watermark.ts");

// Valid 1x1 transparent PNG
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const TINY_PNG_BYTES = new Uint8Array(Buffer.from(TINY_PNG_BASE64, "base64"));
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

test("calcRotatedOrigin places rotated rectangle center exactly at (cx, cy)", () => {
  const angles = [0, 30, -45, 90];
  const cx = 300;
  const cy = 420;
  const w = 160;
  const h = 48;

  for (const deg of angles) {
    const origin = wm.calcRotatedOrigin(cx, cy, w, h, deg);
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const actualCx = origin.x + (w / 2) * cos - (h / 2) * sin;
    const actualCy = origin.y + (w / 2) * sin + (h / 2) * cos;
    assert.ok(Math.abs(actualCx - cx) < 1e-6, `deg=${deg} cx diff=${Math.abs(actualCx - cx)}`);
    assert.ok(Math.abs(actualCy - cy) < 1e-6, `deg=${deg} cy diff=${Math.abs(actualCy - cy)}`);
  }
});

test("computeTileCenters covers corners with staggered rows and guards against tiny gaps", () => {
  const box = { x: 0, y: 0, width: 595, height: 842 };
  const centers = wm.computeTileCenters(box, 120, 40, -10, 0);
  assert.ok(centers.length > 4 && centers.length <= 2000);
  const distinctYs = [...new Set(centers.map((c) => c.cy))];
  assert.ok(distinctYs.length >= 3);
  const row0Xs = centers.filter((c) => c.cy === distinctYs[0]).map((c) => c.cx);
  const row1Xs = centers.filter((c) => c.cy === distinctYs[1]).map((c) => c.cx);
  assert.notEqual(row0Xs[0], row1Xs[0]);
  assert.ok(Math.min(...row0Xs) < 0);
  assert.ok(Math.max(...row0Xs) > box.width);
});

test("pickPageWatermarkKind alternates across pages and falls back gracefully", () => {
  assert.deepEqual(
    [0, 1, 2, 3].map((i) => wm.pickPageWatermarkKind("alternate-text-first", i, true, true)),
    ["text", "logo", "text", "logo"],
  );
  assert.deepEqual(
    [0, 1, 2, 3].map((i) => wm.pickPageWatermarkKind("alternate-logo-first", i, true, true)),
    ["logo", "text", "logo", "text"],
  );
  assert.deepEqual(
    [0, 1].map((i) => wm.pickPageWatermarkKind("alternate-text-first", i, true, false)),
    ["text", "text"],
  );
  assert.deepEqual(
    [0, 1].map((i) => wm.pickPageWatermarkKind("alternate-text-first", i, false, true)),
    ["logo", "logo"],
  );
  assert.equal(wm.pickPageWatermarkKind("alternate-text-first", 0, false, false), null);
});

test("renderWatermarkText handles multiline, variables, and missing fields", () => {
  const text = wm.renderWatermarkText("{{title}}\\n{{author}} · {{date}} · {{nonExistent}}", {
    title: "Grammar Guide",
    author: "coolmochi",
    date: "2026-12-02",
  });
  assert.equal(text, "Grammar Guide\ncoolmochi · 2026-12-02 · ");
  assert.ok(!text.includes("undefined"));
});

test("resolveEffectiveWatermark respects frontmatter and modal override priority", () => {
  const base = wm.mergeWatermarkSettings({
    enabled: true,
    mode: "text",
    text: "Global Watermark",
    opacity: 0.12,
  });

  const batchResolved = wm.resolveEffectiveWatermark(base, {
    modalEnabled: true,
    modalTextOverride: "Modal Text",
    frontMatter: {
      watermark: false,
      watermarkMode: "alternate-logo-first",
      watermarkText: "FM Text",
      watermarkOpacity: 25,
    },
    preferModalOverFrontMatter: false,
  });
  assert.equal(batchResolved.enabled, false);
  assert.equal(batchResolved.mode, "alternate-logo-first");
  assert.equal(batchResolved.resolvedText, "FM Text");
  assert.equal(batchResolved.opacity, 0.25);

  const singleResolved = wm.resolveEffectiveWatermark(base, {
    modalEnabled: true,
    modalTextOverride: "User Typed Override",
    frontMatter: {
      watermark: false,
      watermarkText: "FM Text",
    },
    preferModalOverFrontMatter: true,
  });
  assert.equal(singleResolved.enabled, true);
  assert.equal(singleResolved.resolvedText, "User Typed Override");
});

test("applyWatermarkToPdfBytes embeds shared XObjects once and writes Multiply blend mode across 4 pages", async () => {
  const srcDoc = await PDFDocument.create();
  for (let i = 0; i < 4; i++) {
    srcDoc.addPage([595, 842]);
  }
  const srcBytes = await srcDoc.save();

  const resolved = wm.resolveEffectiveWatermark(
    wm.mergeWatermarkSettings({
      enabled: true,
      mode: "alternate-text-first",
      text: "Study Notes",
      textLayout: "tile",
      logoDataUrl: TINY_PNG_DATA_URL,
      logoLayout: "center",
      logoWidth: 160,
      opacity: 0.12,
      rotate: 30,
      gapX: 160,
      gapY: 140,
    }),
    { modalEnabled: true, fontFamily: '"霞鹜文楷等宽", sans-serif' },
  );

  let textRenderCount = 0;
  const outBytes = await wm.applyWatermarkToPdfBytes(srcBytes, resolved, {
    renderTextPng: () => {
      textRenderCount += 1;
      return { bytes: TINY_PNG_BYTES, width: 100, height: 30 };
    },
  });

  assert.equal(textRenderCount, 1);

  const outDoc = await PDFDocument.load(outBytes);
  assert.equal(outDoc.getPageCount(), 4);

  const imageRefs = new Set();
  let multiplyCount = 0;

  for (const page of outDoc.getPages()) {
    const resources = page.node.Resources();
    const xObjectDict = resources?.lookup(PDFName.of("XObject"));
    if (xObjectDict && typeof xObjectDict.entries === "function") {
      for (const [, ref] of xObjectDict.entries()) {
        imageRefs.add(ref.toString());
      }
    }

    const extGStateDict = resources?.lookup(PDFName.of("ExtGState"));
    if (extGStateDict && typeof extGStateDict.entries === "function") {
      for (const [, ref] of extGStateDict.entries()) {
        const gs = outDoc.context.lookup(ref);
        const bm = gs?.get?.(PDFName.of("BM"));
        if (bm?.toString() === "/Multiply") {
          multiplyCount += 1;
        }
      }
    }
  }

  assert.equal(imageRefs.size, 2, "Should reuse exactly 1 text XObject and 1 logo XObject across all 4 pages");
  assert.ok(multiplyCount >= 4, `Expected Multiply ExtGState on every page, got ${multiplyCount}`);
});

test("pickRandomLogoAngle stays within [-35, 35] and retries when too close to previous page angle", () => {
  const seq = [0.5, 0.52, 0.1, 0.9]; // 0 -> 0°; next 0.52 -> 1° (diff < 10, retries -> 0.1 -> -28°)
  let idx = 0;
  const rng = () => seq[idx++];

  const first = wm.pickRandomLogoAngle(null, rng);
  assert.equal(first, 0);

  const second = wm.pickRandomLogoAngle(first, rng);
  assert.ok(second >= -35 && second <= 35);
  assert.ok(Math.abs(second - first) >= 10, `Expected distinct angle from ${first}, got ${second}`);
});

function extractCmLines(pdfDoc, page) {
  const contents = page.node.Contents();
  const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
  const full = refs
    .map((ref) => {
      const raw = pdfDoc.context.lookup(ref);
      return Buffer.from(decodePDFRawStream(raw).decode()).toString("latin1");
    })
    .join("\n");
  return full
    .split(/\r?\n/)
    .filter((line) => line.endsWith(" cm"))
    .join("\n");
}

test("applyWatermarkToPdfBytes rotates logo pages differently when logoRandomRotate is enabled", async () => {
  const srcDoc = await PDFDocument.create();
  for (let i = 0; i < 3; i++) {
    srcDoc.addPage([595, 842]);
  }
  const srcBytes = await srcDoc.save();

  const resolvedLogo = wm.resolveEffectiveWatermark(
    wm.mergeWatermarkSettings({
      enabled: true,
      mode: "logo",
      logoDataUrl: TINY_PNG_DATA_URL,
      logoLayout: "center",
      logoWidth: 180,
      logoRandomRotate: true,
      opacity: 0.2,
      rotate: 0,
    }),
    { modalEnabled: true },
  );

  const rngValues = [0.1, 0.9, 0.3];
  let idx = 0;
  const outLogoBytes = await wm.applyWatermarkToPdfBytes(srcBytes, resolvedLogo, {
    random: () => rngValues[idx++ % rngValues.length],
  });

  const outLogoDoc = await PDFDocument.load(outLogoBytes);
  assert.equal(outLogoDoc.getPageCount(), 3);

  const logoCm = outLogoDoc.getPages().map((page) => extractCmLines(outLogoDoc, page));
  assert.ok(logoCm[0].includes("cm"));
  assert.notEqual(logoCm[0], logoCm[1]);
  assert.notEqual(logoCm[1], logoCm[2]);

  // Text mode must stay fixed at config.rotate even if logoRandomRotate is true
  const resolvedText = wm.resolveEffectiveWatermark(
    wm.mergeWatermarkSettings({
      enabled: true,
      mode: "text",
      text: "Fixed Text",
      textLayout: "center",
      logoRandomRotate: true,
      rotate: 30,
    }),
    { modalEnabled: true },
  );
  const outTextBytes = await wm.applyWatermarkToPdfBytes(srcBytes, resolvedText, {
    renderTextPng: () => ({ bytes: TINY_PNG_BYTES, width: 100, height: 30 }),
    random: () => rngValues[idx++ % rngValues.length],
  });
  const outTextDoc = await PDFDocument.load(outTextBytes);
  const textCm = outTextDoc.getPages().map((page) => extractCmLines(outTextDoc, page));
  assert.equal(textCm[0], textCm[1]);
  assert.equal(textCm[1], textCm[2]);
});

