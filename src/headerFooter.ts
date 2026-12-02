import type { App } from "obsidian";

export type HeaderAlign = "left" | "center" | "right";

export interface HeaderFooterSettings {
  useCustomHtml: boolean;
  fontFamily: string;
  headerText: string;
  headerFontSize: number;
  headerAlign: HeaderAlign;
  headerColor: string;
  showPageNumber: boolean;
  footerFontSize: number;
  footerColor: string;
  footerRightText: string;
  footerRightFontSize: number;
  footerRightColor: string;
}

export interface TemplateContext {
  title?: string;
  author?: string;
  date?: string;
  frontMatter?: Record<string, unknown>;
}

export const DEFAULT_HEADER_FOOTER_SETTINGS: HeaderFooterSettings = {
  useCustomHtml: false,
  fontFamily: "",
  headerText: "{{title}}",
  headerFontSize: 10,
  headerAlign: "center",
  headerColor: "#666666",
  showPageNumber: true,
  footerFontSize: 10,
  footerColor: "#666666",
  footerRightText: "",
  footerRightFontSize: 10,
  footerRightColor: "#666666",
};

const GENERIC_FONT_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "emoji",
  "math",
  "fangsong",
]);

function clampNumber(val: unknown, fallback: number, min: number, max: number): number {
  const num = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function normalizeColor(val: unknown, fallback: string): string {
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) return trimmed;
  }
  return fallback;
}

export function mergeHeaderFooterSettings(raw?: Partial<HeaderFooterSettings>): HeaderFooterSettings {
  const src = raw ?? {};
  const align = src.headerAlign === "left" || src.headerAlign === "right" ? src.headerAlign : "center";
  return {
    useCustomHtml: typeof src.useCustomHtml === "boolean" ? src.useCustomHtml : DEFAULT_HEADER_FOOTER_SETTINGS.useCustomHtml,
    fontFamily: typeof src.fontFamily === "string" ? src.fontFamily : DEFAULT_HEADER_FOOTER_SETTINGS.fontFamily,
    headerText: typeof src.headerText === "string" ? src.headerText : DEFAULT_HEADER_FOOTER_SETTINGS.headerText,
    headerFontSize: clampNumber(src.headerFontSize, DEFAULT_HEADER_FOOTER_SETTINGS.headerFontSize, 6, 28),
    headerAlign: align,
    headerColor: normalizeColor(src.headerColor, DEFAULT_HEADER_FOOTER_SETTINGS.headerColor),
    showPageNumber: typeof src.showPageNumber === "boolean" ? src.showPageNumber : DEFAULT_HEADER_FOOTER_SETTINGS.showPageNumber,
    footerFontSize: clampNumber(src.footerFontSize, DEFAULT_HEADER_FOOTER_SETTINGS.footerFontSize, 6, 24),
    footerColor: normalizeColor(src.footerColor, DEFAULT_HEADER_FOOTER_SETTINGS.footerColor),
    footerRightText: typeof src.footerRightText === "string" ? src.footerRightText : DEFAULT_HEADER_FOOTER_SETTINGS.footerRightText,
    footerRightFontSize: clampNumber(src.footerRightFontSize, DEFAULT_HEADER_FOOTER_SETTINGS.footerRightFontSize, 6, 24),
    footerRightColor: normalizeColor(src.footerRightColor, DEFAULT_HEADER_FOOTER_SETTINGS.footerRightColor),
  };
}

function formatFontToken(token: string): string | null {
  const cleaned = token.trim().replace(/^["']+|["']+$/g, "").trim();
  if (!cleaned || /^var\(/i.test(cleaned) || cleaned === "??" || cleaned === "inherit" || cleaned === "initial") {
    return null;
  }
  const lower = cleaned.toLowerCase();
  if (GENERIC_FONT_FAMILIES.has(lower)) {
    return lower;
  }
  const safeName = cleaned.replace(/"/g, "");
  if (!safeName) return null;
  if (/[\s\u0080-\uffff]/.test(safeName) || /[^a-zA-Z0-9_-]/.test(safeName)) {
    return `"${safeName}"`;
  }
  return safeName;
}

export function sanitizeFontList(rawList: (string | null | undefined)[]): string {
  const seen = new Set<string>();
  const result: string[] = [];

  const pushToken = (raw: string) => {
    const formatted = formatFontToken(raw);
    if (!formatted) return;
    const key = formatted.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(formatted);
  };

  for (const item of rawList) {
    if (!item || typeof item !== "string") continue;
    for (const part of item.split(",")) {
      pushToken(part);
    }
  }

  for (const fallback of ["system-ui", "-apple-system", "sans-serif"]) {
    pushToken(fallback);
  }

  return result.join(", ");
}

export function resolveObsidianFontFamily(app?: Pick<App, "vault">, customFont?: string): string {
  const candidates: (string | null | undefined)[] = [];
  if (customFont && customFont.trim()) {
    candidates.push(customFont.trim());
  }

  const vault = app?.vault as { getConfig?: (key: string) => unknown } | undefined;
  if (vault?.getConfig) {
    const textFont = vault.getConfig("textFontFamily");
    const interfaceFont = vault.getConfig("interfaceFontFamily");
    if (typeof textFont === "string") candidates.push(textFont);
    if (typeof interfaceFont === "string") candidates.push(interfaceFont);
  }

  if (typeof document !== "undefined" && document.body && typeof getComputedStyle === "function") {
    try {
      const style = getComputedStyle(document.body);
      candidates.push(style.getPropertyValue("--font-text-override"));
      candidates.push(style.getPropertyValue("--font-text"));
    } catch {
      // ignore style read errors in non-DOM contexts
    }
  }

  return sanitizeFontList(candidates);
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatDateYYYYMMDD(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function resolveScalarValue(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (Array.isArray(val)) return val.map((item) => (item == null ? "" : String(item))).filter(Boolean).join(", ");
  if (typeof val === "object") return "";
  return String(val);
}

export function renderInlineTextToHtml(template: string, context: TemplateContext = {}): string {
  if (!template) return "";
  const frontMatter = context.frontMatter ?? {};
  const tokenRegex = /\{\{(.*?)\}\}/g;
  let result = "";
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(template)) !== null) {
    if (match.index > lastIndex) {
      result += escapeHtml(template.slice(lastIndex, match.index));
    }
    const key = match[1].trim();
    if (key === "pageNumber") {
      result += '<span class="pageNumber"></span>';
    } else if (key === "totalPages") {
      result += '<span class="totalPages"></span>';
    } else if (key === "title") {
      const titleVal = context.title ?? resolveScalarValue(frontMatter.title);
      result += titleVal ? escapeHtml(titleVal) : '<span class="title"></span>';
    } else if (key === "date") {
      const dateVal = context.date ?? formatDateYYYYMMDD();
      result += escapeHtml(dateVal);
    } else if (key === "author") {
      const authorVal = context.author ?? resolveScalarValue(frontMatter.author);
      result += escapeHtml(authorVal);
    } else {
      result += escapeHtml(resolveScalarValue(frontMatter[key]));
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < template.length) {
    result += escapeHtml(template.slice(lastIndex));
  }

  return result;
}

export function buildHeaderHtml(
  settings: HeaderFooterSettings,
  fontFamily: string,
  context: TemplateContext = {},
): string {
  const fmHeaderText = typeof context.frontMatter?.headerText === "string" ? context.frontMatter.headerText : undefined;
  const rawText = fmHeaderText !== undefined ? fmHeaderText : settings.headerText;
  if (!rawText || !rawText.trim()) {
    return "<span></span>";
  }

  const contentHtml = renderInlineTextToHtml(rawText, context);
  const safeFont = escapeHtml(fontFamily || sanitizeFontList([]));
  const size = clampNumber(settings.headerFontSize, 10, 6, 28);
  const color = normalizeColor(settings.headerColor, "#666666");
  const align = settings.headerAlign === "left" || settings.headerAlign === "right" ? settings.headerAlign : "center";

  return `<div style="width:100%;padding:0 24px;box-sizing:border-box;font-family:${safeFont};font-size:${size}px;color:${color};text-align:${align};line-height:1.4;">${contentHtml}</div>`;
}

export function buildFooterHtml(
  settings: HeaderFooterSettings,
  fontFamily: string,
  context: TemplateContext = {},
): string {
  const fmRightText =
    typeof context.frontMatter?.footerRightText === "string" ? context.frontMatter.footerRightText : undefined;
  const rawRightText = fmRightText !== undefined ? fmRightText : settings.footerRightText;
  const hasRight = Boolean(rawRightText && rawRightText.trim());
  const hasPageNum = Boolean(settings.showPageNumber);

  if (!hasPageNum && !hasRight) {
    return "<span></span>";
  }

  const safeFont = escapeHtml(fontFamily || sanitizeFontList([]));
  const footerSize = clampNumber(settings.footerFontSize, 10, 6, 24);
  const footerColor = normalizeColor(settings.footerColor, "#666666");
  const rightSize = clampNumber(settings.footerRightFontSize, 10, 6, 24);
  const rightColor = normalizeColor(settings.footerRightColor, "#666666");

  const pageNumHtml = hasPageNum ? '<span class="pageNumber"></span> / <span class="totalPages"></span>' : "";
  const rightHtml = hasRight ? renderInlineTextToHtml(rawRightText, context) : "";

  return `<div style="width:100%;padding:0 24px;box-sizing:border-box;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;column-gap:12px;font-family:${safeFont};line-height:1.4;"><span></span><span style="text-align:center;font-size:${footerSize}px;color:${footerColor};white-space:nowrap;">${pageNumHtml}</span><span style="text-align:right;font-size:${rightSize}px;color:${rightColor};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${rightHtml}</span></div>`;
}

export function injectFontIntoCustomTemplate(html: string, fontFamily: string): string {
  const trimmed = html?.trim();
  if (!trimmed) return "<span></span>";
  const resolvedFont = fontFamily || sanitizeFontList([]);
  const safeFont = escapeHtml(resolvedFont);
  return `<style>body, div, span, p { font-family: ${safeFont}; }</style>${html}`;
}
