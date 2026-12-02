import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import esbuild from "esbuild";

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

const hf = loadTsModule("src/headerFooter.ts");

test("sanitizeFontList quotes CJK/spaced fonts, strips var(), deduplicates, and adds fallbacks", () => {
  const result = hf.sanitizeFontList([
    "霞鹜文楷等宽, var(--font-default), '霞鹜文楷等宽', Inter, sans-serif",
    "  ?? ",
    "霞鹜文楷等宽",
  ]);
  assert.equal(result, '"霞鹜文楷等宽", Inter, sans-serif, system-ui, -apple-system');
});

test("resolveObsidianFontFamily prioritizes custom font over vault textFontFamily", () => {
  const fakeApp = {
    vault: {
      getConfig(key) {
        if (key === "textFontFamily") return "霞鹜文楷等宽";
        if (key === "interfaceFontFamily") return "微软雅黑";
        return undefined;
      },
    },
  };

  const inherited = hf.resolveObsidianFontFamily(fakeApp);
  assert.ok(inherited.startsWith('"霞鹜文楷等宽", "微软雅黑"'), `Got: ${inherited}`);

  const overridden = hf.resolveObsidianFontFamily(fakeApp, "Noto Serif SC");
  assert.ok(overridden.startsWith('"Noto Serif SC", "霞鹜文楷等宽"'), `Got: ${overridden}`);
});

test("renderInlineTextToHtml interpolates variables, escapes HTML, and omits undefined", () => {
  const html = hf.renderInlineTextToHtml(
    "Title: {{title}} | Date: {{date}} | Author: {{author}} | Missing: {{unknown}} | Page {{pageNumber}}/{{totalPages}}",
    {
      title: "Note <A&B>",
      date: "2026-12-02",
      author: "coolmochi",
      frontMatter: {},
    },
  );
  assert.equal(
    html,
    'Title: Note &lt;A&amp;B&gt; | Date: 2026-12-02 | Author: coolmochi | Missing:  | Page <span class="pageNumber"></span>/<span class="totalPages"></span>',
  );
  assert.ok(!html.includes("undefined"));
});

test("buildHeaderHtml applies size, align, color, font-family, and frontmatter headerText override", () => {
  const settings = hf.mergeHeaderFooterSettings({
    headerText: "{{title}}",
    headerFontSize: 14,
    headerAlign: "right",
    headerColor: "#333333",
  });

  const html = hf.buildHeaderHtml(settings, '"霞鹜文楷等宽", sans-serif', {
    title: "Default Title",
    frontMatter: { headerText: "Custom Header" },
  });

  assert.ok(html.includes('font-family:&quot;霞鹜文楷等宽&quot;, sans-serif'));
  assert.ok(html.includes("font-size:14px"));
  assert.ok(html.includes("text-align:right"));
  assert.ok(html.includes("color:#333333"));
  assert.ok(html.includes(">Custom Header<"));
});

test("buildFooterHtml renders 3-column grid with centered page numbers and bottom-right text", () => {
  const settings = hf.mergeHeaderFooterSettings({
    showPageNumber: true,
    footerFontSize: 11,
    footerColor: "#444444",
    footerRightText: "© {{author}} · {{date}}",
    footerRightFontSize: 9,
    footerRightColor: "#999999",
  });

  const html = hf.buildFooterHtml(settings, '"霞鹜文楷等宽", sans-serif', {
    date: "2026-12-02",
    frontMatter: { author: "coolmochi" },
  });

  assert.ok(html.includes("grid-template-columns:1fr auto 1fr"));
  assert.ok(html.includes('<span class="pageNumber"></span> / <span class="totalPages"></span>'));
  assert.ok(html.includes("font-size:11px;color:#444444"));
  assert.ok(html.includes("font-size:9px;color:#999999"));
  assert.ok(html.includes("© coolmochi · 2026-12-02"));
});

test("buildFooterHtml handles right-only text and empty footer cleanly", () => {
  const rightOnly = hf.mergeHeaderFooterSettings({
    showPageNumber: false,
    footerRightText: "Site Footer",
  });
  const htmlRightOnly = hf.buildFooterHtml(rightOnly, "sans-serif", {});
  assert.ok(htmlRightOnly.includes("Site Footer"));
  assert.ok(!htmlRightOnly.includes("pageNumber"));

  const empty = hf.mergeHeaderFooterSettings({
    showPageNumber: false,
    footerRightText: "   ",
  });
  assert.equal(hf.buildFooterHtml(empty, "sans-serif", {}), "<span></span>");
});

test("injectFontIntoCustomTemplate prepends font style tag", () => {
  const out = hf.injectFontIntoCustomTemplate('<div style="text-align:center;"><span class="title"></span></div>', '"霞鹜文楷等宽", sans-serif');
  assert.ok(out.startsWith('<style>body, div, span, p { font-family: &quot;霞鹜文楷等宽&quot;, sans-serif; }</style>'));
});
