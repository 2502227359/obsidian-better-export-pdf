import { BlendMode, PDFDocument, type PDFImage, degrees } from "pdf-lib";
import { formatDateYYYYMMDD, sanitizeFontList } from "./headerFooter";

export type WatermarkMode = "text" | "logo" | "alternate-text-first" | "alternate-logo-first";
export type WatermarkLayout = "tile" | "center";

export interface WatermarkSettings {
  enabled: boolean;
  mode: WatermarkMode;
  text: string;
  textLayout: WatermarkLayout;
  fontSize: number;
  color: string;
  logoDataUrl: string;
  logoFileName: string;
  logoLayout: WatermarkLayout;
  logoWidth: number;
  logoRandomRotate: boolean;
  opacity: number;
  rotate: number;
  gapX: number;
  gapY: number;
}

export interface WatermarkTextContext {
  title?: string;
  author?: string;
  date?: string;
  frontMatter?: Record<string, unknown>;
}

export interface ResolvedWatermarkConfig extends WatermarkSettings {
  resolvedText: string;
  fontFamily: string;
}

export interface RenderTextPngResult {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export const DEFAULT_WATERMARK_SETTINGS: WatermarkSettings = {
  enabled: false,
  mode: "text",
  text: "",
  textLayout: "tile",
  fontSize: 20,
  color: "#888888",
  logoDataUrl: "",
  logoFileName: "",
  logoLayout: "center",
  logoWidth: 180,
  logoRandomRotate: false,
  opacity: 0.12,
  rotate: 30,
  gapX: 140,
  gapY: 120,
};

const VALID_MODES = new Set<WatermarkMode>(["text", "logo", "alternate-text-first", "alternate-logo-first"]);
const VALID_LAYOUTS = new Set<WatermarkLayout>(["tile", "center"]);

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

export function isValidWatermarkMode(val: unknown): val is WatermarkMode {
  return typeof val === "string" && VALID_MODES.has(val as WatermarkMode);
}

export function mergeWatermarkSettings(raw?: Partial<WatermarkSettings>): WatermarkSettings {
  const src = raw ?? {};
  const mode = isValidWatermarkMode(src.mode) ? src.mode : DEFAULT_WATERMARK_SETTINGS.mode;
  const textLayout = VALID_LAYOUTS.has(src.textLayout as WatermarkLayout)
    ? (src.textLayout as WatermarkLayout)
    : DEFAULT_WATERMARK_SETTINGS.textLayout;
  const logoLayout = VALID_LAYOUTS.has(src.logoLayout as WatermarkLayout)
    ? (src.logoLayout as WatermarkLayout)
    : DEFAULT_WATERMARK_SETTINGS.logoLayout;

  return {
    enabled: typeof src.enabled === "boolean" ? src.enabled : DEFAULT_WATERMARK_SETTINGS.enabled,
    mode,
    text: typeof src.text === "string" ? src.text : DEFAULT_WATERMARK_SETTINGS.text,
    textLayout,
    fontSize: clampNumber(src.fontSize, DEFAULT_WATERMARK_SETTINGS.fontSize, 8, 120),
    color: normalizeColor(src.color, DEFAULT_WATERMARK_SETTINGS.color),
    logoDataUrl: typeof src.logoDataUrl === "string" ? src.logoDataUrl : DEFAULT_WATERMARK_SETTINGS.logoDataUrl,
    logoFileName: typeof src.logoFileName === "string" ? src.logoFileName : DEFAULT_WATERMARK_SETTINGS.logoFileName,
    logoLayout,
    logoWidth: clampNumber(src.logoWidth, DEFAULT_WATERMARK_SETTINGS.logoWidth, 20, 800),
    logoRandomRotate:
      typeof src.logoRandomRotate === "boolean"
        ? src.logoRandomRotate
        : DEFAULT_WATERMARK_SETTINGS.logoRandomRotate,
    opacity: clampNumber(src.opacity, DEFAULT_WATERMARK_SETTINGS.opacity, 0.02, 0.5),
    rotate: clampNumber(src.rotate, DEFAULT_WATERMARK_SETTINGS.rotate, -90, 90),
    gapX: clampNumber(src.gapX, DEFAULT_WATERMARK_SETTINGS.gapX, 20, 600),
    gapY: clampNumber(src.gapY, DEFAULT_WATERMARK_SETTINGS.gapY, 20, 600),
  };
}

function resolveScalarValue(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (Array.isArray(val)) return val.map((item) => (item == null ? "" : String(item))).filter(Boolean).join(", ");
  if (typeof val === "object") return "";
  return String(val);
}

export function renderWatermarkText(template: string, context: WatermarkTextContext = {}): string {
  if (!template) return "";
  const frontMatter = context.frontMatter ?? {};
  const normalized = template.replace(/\\n/g, "\n");
  return normalized.replace(/\{\{(.*?)\}\}/g, (_match, rawKey: string) => {
    const key = rawKey.trim();
    if (key === "title") {
      return context.title ?? resolveScalarValue(frontMatter.title);
    }
    if (key === "author") {
      return context.author ?? resolveScalarValue(frontMatter.author);
    }
    if (key === "date") {
      return context.date ?? formatDateYYYYMMDD();
    }
    return resolveScalarValue(frontMatter[key]);
  });
}

export function resolveEffectiveWatermark(
  base: WatermarkSettings,
  options: {
    modalEnabled?: boolean;
    modalTextOverride?: string;
    frontMatter?: Record<string, unknown>;
    title?: string;
    date?: string;
    preferModalOverFrontMatter?: boolean;
    fontFamily?: string;
  } = {},
): ResolvedWatermarkConfig {
  const mergedBase = mergeWatermarkSettings(base);
  const fm = options.frontMatter ?? {};
  const preferModal = Boolean(options.preferModalOverFrontMatter);

  let enabled = mergedBase.enabled;
  if (preferModal) {
    if (typeof options.modalEnabled === "boolean") {
      enabled = options.modalEnabled;
    } else if (typeof fm.watermark === "boolean") {
      enabled = fm.watermark;
    }
  } else {
    if (typeof options.modalEnabled === "boolean") {
      enabled = options.modalEnabled;
    }
    if (typeof fm.watermark === "boolean") {
      enabled = fm.watermark;
    }
  }

  let mode = mergedBase.mode;
  if (isValidWatermarkMode(fm.watermarkMode)) {
    mode = fm.watermarkMode;
  }

  let opacity = mergedBase.opacity;
  if (typeof fm.watermarkOpacity === "number" && Number.isFinite(fm.watermarkOpacity)) {
    const rawOp = fm.watermarkOpacity > 1 ? fm.watermarkOpacity / 100 : fm.watermarkOpacity;
    opacity = clampNumber(rawOp, mergedBase.opacity, 0.02, 0.5);
  }

  let textTemplate = mergedBase.text;
  const fmText = typeof fm.watermarkText === "string" ? fm.watermarkText : undefined;
  const modalText =
    typeof options.modalTextOverride === "string" && options.modalTextOverride.trim().length > 0
      ? options.modalTextOverride
      : undefined;

  if (preferModal) {
    if (modalText !== undefined) {
      textTemplate = modalText;
    } else if (fmText !== undefined) {
      textTemplate = fmText;
    }
  } else {
    if (fmText !== undefined) {
      textTemplate = fmText;
    } else if (modalText !== undefined) {
      textTemplate = modalText;
    }
  }

  const resolvedText = renderWatermarkText(textTemplate, {
    title: options.title,
    date: options.date,
    frontMatter: fm,
  }).trim();

  return {
    ...mergedBase,
    enabled,
    mode,
    opacity,
    text: textTemplate,
    resolvedText,
    fontFamily: options.fontFamily || sanitizeFontList([]),
  };
}

export function calcRotatedOrigin(
  cx: number,
  cy: number,
  width: number,
  height: number,
  angleDeg: number,
): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: cx - (width / 2) * cos + (height / 2) * sin,
    y: cy - (width / 2) * sin - (height / 2) * cos,
  };
}

export function computeTileCenters(
  box: { x: number; y: number; width: number; height: number },
  itemW: number,
  itemH: number,
  gapX: number,
  gapY: number,
): Array<{ cx: number; cy: number }> {
  const safeW = Math.max(1, itemW);
  const safeH = Math.max(1, itemH);
  const stepX = Math.max(20, safeW + Math.max(20, gapX));
  const stepY = Math.max(20, safeH + Math.max(20, gapY));
  const pad = Math.ceil(Math.hypot(safeW, safeH)) + Math.max(stepX, stepY);

  const startX = box.x - pad;
  const endX = box.x + box.width + pad;
  const startY = box.y - pad;
  const endY = box.y + box.height + pad;

  const centers: Array<{ cx: number; cy: number }> = [];
  const maxPoints = 2000;

  let row = 0;
  for (let cy = startY; cy <= endY; cy += stepY) {
    const offsetX = row % 2 === 1 ? stepX / 2 : 0;
    for (let cx = startX + offsetX; cx <= endX; cx += stepX) {
      centers.push({ cx, cy });
      if (centers.length >= maxPoints) {
        return centers;
      }
    }
    row += 1;
  }

  return centers;
}

export function pickPageWatermarkKind(
  mode: WatermarkMode,
  pageIndex: number,
  hasText: boolean,
  hasLogo: boolean,
): "text" | "logo" | null {
  if (mode === "text") {
    return hasText ? "text" : null;
  }
  if (mode === "logo") {
    return hasLogo ? "logo" : null;
  }

  const isEvenIndex = pageIndex % 2 === 0;
  const primary: "text" | "logo" =
    mode === "alternate-text-first" ? (isEvenIndex ? "text" : "logo") : isEvenIndex ? "logo" : "text";
  const secondary: "text" | "logo" = primary === "text" ? "logo" : "text";

  if (primary === "text") {
    if (hasText) return "text";
    return hasLogo ? "logo" : null;
  }
  if (hasLogo) return "logo";
  return hasText ? "text" : null;
}

export function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const base64 = match[1];

  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(base64, "base64"));
  }
  if (typeof atob === "function") {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return null;
}

export function renderTextToPngBytes(
  text: string,
  opts: { fontSize: number; color: string; fontFamily: string; dpr?: number },
): RenderTextPngResult {
  if (typeof document === "undefined") {
    throw new Error("Canvas rendering requires a browser DOM environment.");
  }

  const dpr = opts.dpr ?? 3;
  const lines = text.split(/\r?\n/);
  const fontSize = clampNumber(opts.fontSize, 20, 8, 120);
  const lineHeight = fontSize * 1.35;
  const fontSpec = `${fontSize}px ${opts.fontFamily || sanitizeFontList([])}`;

  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");
  if (!measureCtx) {
    throw new Error("Failed to acquire 2D canvas context.");
  }
  measureCtx.font = fontSpec;

  let maxLineWidth = 10;
  for (const line of lines) {
    const metrics = measureCtx.measureText(line || " ");
    maxLineWidth = Math.max(maxLineWidth, metrics.width);
  }

  const paddingX = Math.max(8, fontSize * 0.4);
  const paddingY = Math.max(6, fontSize * 0.3);
  const logicalWidth = Math.ceil(maxLineWidth + paddingX * 2);
  const logicalHeight = Math.ceil(lines.length * lineHeight + paddingY * 2);

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(logicalWidth * dpr));
  canvas.height = Math.max(1, Math.ceil(logicalHeight * dpr));

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Failed to acquire 2D canvas context.");
  }

  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, logicalWidth, logicalHeight);
  ctx.font = fontSpec;
  ctx.fillStyle = normalizeColor(opts.color, "#888888");
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const centerX = logicalWidth / 2;
  const firstLineY = paddingY + lineHeight / 2;
  lines.forEach((line, idx) => {
    ctx.fillText(line, centerX, firstLineY + idx * lineHeight);
  });

  const pngDataUrl = canvas.toDataURL("image/png");
  const bytes = dataUrlToUint8Array(pngDataUrl);
  if (!bytes) {
    throw new Error("Failed to encode watermark text canvas to PNG.");
  }

  return {
    bytes,
    width: logicalWidth,
    height: logicalHeight,
  };
}

export async function normalizeImageFileToPngDataUrl(file: File, maxDimension = 1024): Promise<string> {
  if (typeof document === "undefined") {
    throw new Error("Image normalization requires a browser DOM environment.");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`Failed to load image: ${file.name}`));
      image.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width || 256;
    const srcH = img.naturalHeight || img.height || 256;
    const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Failed to acquire 2D canvas context.");
    }
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function pickRandomLogoAngle(
  prevAngle: number | null,
  randomFn: () => number = Math.random,
  minDeg = -35,
  maxDeg = 35,
): number {
  const span = maxDeg - minDeg + 1;
  const draw = () => Math.min(maxDeg, Math.max(minDeg, Math.floor(randomFn() * span) + minDeg));
  let angle = draw();
  if (prevAngle !== null) {
    for (let i = 0; i < 3 && Math.abs(angle - prevAngle) < 10; i++) {
      angle = draw();
    }
  }
  return angle;
}

export interface ApplyWatermarkDeps {
  renderTextPng?: typeof renderTextToPngBytes;
  onWarn?: (msg: string) => void;
  random?: () => number;
}

export async function applyWatermarkToPdf(
  pdfDoc: PDFDocument,
  config: ResolvedWatermarkConfig,
  deps: ApplyWatermarkDeps = {},
): Promise<boolean> {
  if (!config.enabled) {
    return false;
  }

  const needsText = config.mode !== "logo";
  const needsLogo = config.mode !== "text";

  let textImage: PDFImage | null = null;
  let textDim: { width: number; height: number } | null = null;

  if (needsText && config.resolvedText) {
    const renderer = deps.renderTextPng ?? renderTextToPngBytes;
    const rendered = renderer(config.resolvedText, {
      fontSize: config.fontSize,
      color: config.color,
      fontFamily: config.fontFamily,
    });
    textImage = await pdfDoc.embedPng(rendered.bytes);
    textDim = { width: rendered.width, height: rendered.height };
  }

  let logoImage: PDFImage | null = null;
  let logoDim: { width: number; height: number } | null = null;

  if (needsLogo && config.logoDataUrl) {
    const logoBytes = dataUrlToUint8Array(config.logoDataUrl);
    if (logoBytes) {
      logoImage = await pdfDoc.embedPng(logoBytes);
      const baseWidth = clampNumber(config.logoWidth, 180, 20, 800);
      const aspect = logoImage.width > 0 ? logoImage.height / logoImage.width : 1;
      logoDim = {
        width: baseWidth,
        height: Math.max(1, baseWidth * aspect),
      };
    }
  }

  const hasText = Boolean(textImage && textDim);
  const hasLogo = Boolean(logoImage && logoDim);

  if (!hasText && !hasLogo) {
    deps.onWarn?.("Watermark skipped: neither watermark text nor logo image is configured.");
    return false;
  }

  if (needsLogo && !hasLogo && config.mode !== "text") {
    deps.onWarn?.("Watermark warning: Logo image is missing, falling back where possible.");
  }

  const pages = pdfDoc.getPages();
  const randomFn = deps.random ?? Math.random;
  let lastLogoCenterAngle: number | null = null;
  let modified = false;

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const page = pages[pageIndex];
    const kind = pickPageWatermarkKind(config.mode, pageIndex, hasText, hasLogo);
    if (!kind) continue;

    const image = kind === "text" ? textImage! : logoImage!;
    const rawDim = kind === "text" ? textDim! : logoDim!;
    const layout = kind === "text" ? config.textLayout : config.logoLayout;
    const useRandomLogoAngle = kind === "logo" && config.logoRandomRotate;

    const cropBox = page.getCropBox();
    const box =
      cropBox && cropBox.width > 0 && cropBox.height > 0
        ? cropBox
        : { x: 0, y: 0, ...page.getSize() };

    if (layout === "center") {
      const maxW = box.width * 0.85;
      const maxH = box.height * 0.85;
      const fitScale = Math.min(1, maxW / rawDim.width, maxH / rawDim.height);
      const drawW = rawDim.width * fitScale;
      const drawH = rawDim.height * fitScale;
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      let angle = config.rotate;
      if (useRandomLogoAngle) {
        angle = pickRandomLogoAngle(lastLogoCenterAngle, randomFn);
        lastLogoCenterAngle = angle;
      }
      const origin = calcRotatedOrigin(cx, cy, drawW, drawH, angle);

      page.drawImage(image, {
        x: origin.x,
        y: origin.y,
        width: drawW,
        height: drawH,
        rotate: degrees(angle),
        opacity: config.opacity,
        blendMode: BlendMode.Multiply,
      });
      modified = true;
    } else {
      const centers = computeTileCenters(box, rawDim.width, rawDim.height, config.gapX, config.gapY);
      for (const { cx, cy } of centers) {
        const angle = useRandomLogoAngle ? pickRandomLogoAngle(null, randomFn) : config.rotate;
        const origin = calcRotatedOrigin(cx, cy, rawDim.width, rawDim.height, angle);
        page.drawImage(image, {
          x: origin.x,
          y: origin.y,
          width: rawDim.width,
          height: rawDim.height,
          rotate: degrees(angle),
          opacity: config.opacity,
          blendMode: BlendMode.Multiply,
        });
      }
      if (centers.length > 0) {
        modified = true;
      }
    }
  }

  return modified;
}

export async function applyWatermarkToPdfBytes(
  data: Uint8Array,
  config: ResolvedWatermarkConfig,
  deps: ApplyWatermarkDeps = {},
): Promise<Uint8Array> {
  if (!config.enabled) {
    return data;
  }

  const pdfDoc = await PDFDocument.load(data);
  const applied = await applyWatermarkToPdf(pdfDoc, config, deps);
  if (!applied) {
    return data;
  }
  return await pdfDoc.save();
}
