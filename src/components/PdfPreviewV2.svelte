<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type BetterExportPdfPlugin from "../main";
  import type { ExportConfigType, ExportConfigModal, DocType, FileListType, DocV2Type } from "../modal";
  import { Notice, TFile, loadPdfJs } from "obsidian";
  import {
    activatePrintElement,
    fixDocV2,
    parkPrintElement,
    preparePrintTheme,
    printToPdf,
    renderMarkdownV2,
  } from "../render";
  import * as electron from "electron";
  import { getHeadingTree, px2mm, safeParseInt, sleep } from "../utils";
  import pLimit from "p-limit";
  import { icon, mountCanvas, mountNode } from "../actions";
  const fs = require("fs").promises;
  import * as os from "os";
  import * as path from "path";
  import { editPDF, getOutputFile, getOutputPath, makePrintOptions } from "../pdf";
  import Switch from "./Switch.svelte";
  import { Mutex } from "../utils/mutex";
  import { initRenderStates, completeRenderState, type RenderState } from "../utils/renderStates";
  import { PageSizeCalculator } from "../utils/pageSize";
  import { resolveObsidianFontFamily } from "../headerFooter";
  import { applyWatermarkToPdfBytes, resolveEffectiveWatermark } from "../watermark";

  const AUTO_PREVIEW_MAX_BYTES = 2 * 1024 * 1024;
  const AUTO_PREVIEW_MAX_FILES = 40;
  const LARGE_RENDER_CONCURRENCY = 2;
  const PDF_PREVIEW_MAX_PAGES = 30;
  const PDF_PREVIEW_SCALE = 1.25;

  let {
    modal,
    plugin,
    config = $bindable(),
  }: {
    modal: ExportConfigModal;
    plugin: BetterExportPdfPlugin;
    config: ExportConfigType;
  } = $props();

  const settings = $derived(plugin.settings);
  let isPDF = $state(false);
  let rendering = $state(false);

  // State
  let renderStates = $state<RenderState[]>([]);
  let scale = $state(0.75);
  let previewEl = $state<HTMLDivElement>();
  let docs = $state<DocType[]>([]);
  let previewSizes = $state<{ width: number; height: number }[]>([]);
  let canvasDocs = $state<HTMLCanvasElement[]>([]);
  let pdfCaches = $state<Record<string, string[]>>({});
  let preConfig = $state.snapshot(config);
  let autoPreviewSkipped = $state(false);
  let autoPreviewSkipMessage = $state("");
  let pdfPreviewLimitMessage = $state("");
  let pdfRenderPromise: Promise<void> | null = null;

  const pageSizeCalc = new PageSizeCalculator(config);

  export function calcPageSize() {
    if (!previewEl) return;
    scale = pageSizeCalc.calc(previewEl);
  }
  export async function handleChangeSize() {
    await calcPageSize();
  }

  function totalSourceBytes(data: FileListType) {
    return data.reduce((total, item) => total + (item.file.stat?.size ?? 0), 0);
  }

  function formatBytes(bytes: number) {
    if (bytes < 1024 * 1024) {
      return `${Math.ceil(bytes / 1024)} KB`;
    }
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  function shouldSkipAutoPreview(data: FileListType) {
    return data.length > AUTO_PREVIEW_MAX_FILES || totalSourceBytes(data) > AUTO_PREVIEW_MAX_BYTES;
  }

  async function renderDocsForExport() {
    const { data } = await modal.getAllFilesV2();
    renderStates = initRenderStates(data);
    return renderFiles(data, (i) => {
      renderStates = completeRenderState(renderStates, i);
    });
  }

  async function renderFiles(data: FileListType, cb?: (i: number) => void) {
    const configuredConcurrency = safeParseInt(settings.concurrency) || 5;
    const concurrency = shouldSkipAutoPreview(data)
      ? Math.min(configuredConcurrency, LARGE_RENDER_CONCURRENCY)
      : configuredConcurrency;
    const limit = pLimit(concurrency);
    const currentConfig = $state.snapshot(config);
    console.debug("file list data:", data);
    const inputs = data.map((param, i) =>
      limit(async () => {
        const res = await renderMarkdownV2({
          app: modal.app,
          file: param.file,
          config: currentConfig,
        });
        cb?.(i);
        return res;
      }),
    );
    let _docs = [...(await Promise.all(inputs))] as DocV2Type[];

    console.debug(_docs, modal.multiplePdf);

    if (!modal.multiplePdf && _docs.length > 1) {
      _docs = modal.mergeDocV2(_docs);
    }
    return _docs.map(({ doc, ...rest }) => {
      return { ...rest, doc: fixDocV2(doc, rest.file?.basename ?? doc.title) as HTMLDivElement };
    });
  }

  export async function renderPreview(render = true, initialData?: FileListType) {
    if (render) {
      const data = initialData ?? (await modal.getAllFilesV2()).data;
      autoPreviewSkipped = false;
      autoPreviewSkipMessage = "";
      renderStates = initRenderStates(data);
      docs = await renderFiles(data, (i) => {
        renderStates = completeRenderState(renderStates, i);
      });
    }

    calcPageSize();
  }

  export async function toggleTitle(value: boolean) {
    docs = docs.map(({ doc, ...rest }) => {
      const _title = doc?.querySelector("h1.__title__") as HTMLHeadingElement;
      if (_title) {
        _title.style.display = value ? "block" : "none";
      }
      return { doc, ...rest };
    });

    previewEl?.querySelectorAll("h1.__title__").forEach((el: HTMLHeadElement) => {
      el.style.display = value ? "block" : "none";
    });
  }

  function measurePreviewItem(el: HTMLElement, index: number) {
    const measure = () => {
      previewSizes[index] = { width: el.offsetWidth, height: el.offsetHeight };
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return { destroy: () => observer.disconnect() };
  }

  onMount(() => {
    if (!previewEl) return;
    pageSizeCalc.startObserver(previewEl);

    let mounted = true;
    void (async () => {
      const { data } = await modal.getAllFilesV2();
      if (!mounted) return;

      if (shouldSkipAutoPreview(data)) {
        const totalBytes = totalSourceBytes(data);
        autoPreviewSkipped = true;
        autoPreviewSkipMessage = `Large document preview skipped (${data.length} files, ${formatBytes(totalBytes)}). Export will render directly.`;
        renderStates = [];
        calcPageSize();
        return;
      }

      await renderPreview(true, data);
    })();

    return () => {
      mounted = false;
      pageSizeCalc.stopObserver();
    };
  });

  onDestroy(() => {
    // 只清理当前组件内部的 .print 元素
    document.querySelectorAll(".print").forEach((el) => el.remove());
    canvasDocs = [];
    void cleanupPdfCache();
  });

  $effect(() => {
    console.debug("config:", $state.snapshot(config));
  });

  const mutex = new Mutex();

  export async function exportToPDF({
    el,
    outputFile,
    title,
    frontMatter,
    onlyPreview = false,
  }: {
    el: HTMLDivElement;
    outputFile: string;
    title: string;
    frontMatter?: DocType["frontMatter"];
    onlyPreview?: boolean;
  }) {
    const resolvedFrontMatter = frontMatter ?? docs[0]?.frontMatter;
    const fontFamily = resolveObsidianFontFamily(modal.app, settings.headerFooter?.fontFamily);
    const resolvedTitle = resolvedFrontMatter?.title ?? title;
    const currentPrintOptions = makePrintOptions(
      { ...settings, ...config },
      resolvedFrontMatter,
      { fontFamily, title: resolvedTitle },
    );

    console.debug("printOptions:", currentPrintOptions);
    const pdfOptions = {
      ...currentPrintOptions,
      filepath: outputFile,
    };

    await mutex.run(async () => {
      // 防止标题污染, 同一时间只有一个PDF被渲染
      document.title = title;
      await printToPdf(el, pdfOptions);
    });

    const resolvedWatermark = resolveEffectiveWatermark(settings.watermark, {
      modalEnabled: config.watermarkEnabled,
      modalTextOverride: config.watermarkTextOverride,
      frontMatter: resolvedFrontMatter,
      title: resolvedTitle,
      preferModalOverFrontMatter: !modal.multiplePdf,
      fontFamily,
    });

    if (onlyPreview) {
      if (resolvedWatermark.enabled) {
        const rawBytes = new Uint8Array(await fs.readFile(outputFile));
        const watermarked = await applyWatermarkToPdfBytes(rawBytes, resolvedWatermark);
        if (watermarked !== rawBytes) {
          await fs.writeFile(outputFile, watermarked);
        }
      }
      return;
    }

    let data = await fs.readFile(outputFile);

    data = await editPDF(data, {
      headings: getHeadingTree(el as unknown as Document),
      frontMatter: resolvedFrontMatter,
      displayMetadata: settings?.displayMetadata,
      maxLevel: safeParseInt(settings?.maxLevel, 6),
      watermark: resolvedWatermark,
      onWatermarkWarn: (msg) => new Notice(msg),
    });

    await fs.writeFile(outputFile, data);
    if (config.open) {
      // @ts-ignore
      electron.remote.shell.openPath(outputFile);
    }
  }

  export async function printDocs({
    docs,
    outfiles,
    cb,
    onlyPreview,
  }: {
    docs: DocType[];
    outfiles: string[];
    cb?: any;
    onlyPreview?: boolean;
  }) {
    const currentTitle = document.title;

    docs.forEach(({ doc }) => {
      parkPrintElement(doc as HTMLElement);
    });

    try {
      for (const [i, outfile] of outfiles.entries()) {
        const { doc, file, frontMatter } = docs[i] as {
          doc: HTMLDivElement;
          file: TFile;
          frontMatter?: DocType["frontMatter"];
        };
        const title = file.basename;
        const restoreTheme = preparePrintTheme(doc);
        activatePrintElement(doc);
        try {
          await sleep(500);

          await exportToPDF({ el: doc, outputFile: outfile, title, frontMatter, onlyPreview });
          if (cb) {
            await cb(outfile);
          }
        } finally {
          parkPrintElement(doc);
          restoreTheme();
        }
      }
    } finally {
      docs.forEach(({ doc }) => {
        parkPrintElement(doc as HTMLElement);
      });
      document.title = currentTitle;
    }
  }

  export async function handlePrintToPDF() {
    const title = (modal.file as TFile)?.basename ?? modal.file?.name;
    let exportDocs = docs;

    const files = [];
    if (modal.multiplePdf) {
      const outputPath = await getOutputPath(title);
      if (!outputPath) {
        return false;
      }
      if (exportDocs.length === 0) {
        exportDocs = await renderDocsForExport();
      }
      files.push(...exportDocs.map((item) => `${outputPath}/${item.file.basename}.pdf`));
    } else {
      const outputFile = await getOutputFile(title, settings.isTimestamp);
      if (!outputFile) {
        return false;
      }
      if (exportDocs.length === 0) {
        exportDocs = await renderDocsForExport();
      }
      files.push(outputFile);
    }

    await printDocs({ docs: exportDocs, outfiles: files });
    return true;
  }

  async function cleanupPdfCache(keepKey?: string) {
    const nextCaches: Record<string, string[]> = {};

    for (const [key, files] of Object.entries(pdfCaches)) {
      if (key === keepKey) {
        nextCaches[key] = files;
        continue;
      }

      for (const file of files) {
        await fs.unlink(file).catch(() => {});
      }
    }

    pdfCaches = nextCaches;
  }

  async function renderPdf() {
    if (pdfRenderPromise) {
      return pdfRenderPromise;
    }

    pdfRenderPromise = renderPdfInternal().finally(() => {
      pdfRenderPromise = null;
    });
    return pdfRenderPromise;
  }

  async function renderPdfInternal() {
    // 1. 加载 PDF.js 库
    rendering = true;
    pdfPreviewLimitMessage = "";
    canvasDocs = [];

    try {
      if (docs.length === 0) {
        if (autoPreviewSkipped) {
          pdfPreviewLimitMessage = "PDF preview is disabled for large documents to reduce memory usage. Export will render directly.";
          return;
        }

        await renderPreview(true);
      }

      const pdfjsLib = await loadPdfJs();
      const tempDir = os.tmpdir();

      let numPages = 0;

      async function renderCanvas(tmpfile: string) {
        if (numPages >= PDF_PREVIEW_MAX_PAGES) {
          pdfPreviewLimitMessage = `PDF preview limited to the first ${PDF_PREVIEW_MAX_PAGES} pages to reduce memory usage.`;
          return;
        }

        // 2. 读取文件为 ArrayBuffer
        const content = await fs.readFile(tmpfile);

        // // 3. 加载文档
        const loadingTask = pdfjsLib.getDocument({ data: content });
        const pdf = await loadingTask.promise;

        console.debug("loading tmp file", pdf.numPages);

        const pagesToRender = Math.min(pdf.numPages, PDF_PREVIEW_MAX_PAGES - numPages);
        if (pagesToRender < pdf.numPages) {
          pdfPreviewLimitMessage = `PDF preview limited to the first ${PDF_PREVIEW_MAX_PAGES} pages to reduce memory usage.`;
        }

        // 4. 循环处理每一页
        for (let i = 1; i <= pagesToRender; i++) {
          const page = await pdf.getPage(i);

          // 创建 Canvas 节点
          const canvas = document.createElement("canvas");
          const context = canvas.getContext("2d");
          if (!context) continue;

          const viewport = page.getViewport({ scale: PDF_PREVIEW_SCALE }); // 设置缩放
          canvas.height = viewport.height;
          canvas.width = viewport.width;

          // 渲染到 Canvas
          await page.render({
            canvasContext: context,
            viewport: viewport,
          }).promise;

          canvasDocs.push(canvas);
          numPages += 1;
        }
      }

      const fontFamily = resolveObsidianFontFamily(modal.app, settings.headerFooter?.fontFamily);
      const key = JSON.stringify({
        config: $state.snapshot(config),
        watermark: settings.watermark,
        headerFooter: settings.headerFooter,
        fontFamily,
      });
      await cleanupPdfCache(key);
      if (!pdfCaches[key]) {
        // 生成一个唯一的文件名

        const tempFiles = docs.map(({ file }) =>
          path.join(tempDir, `obsidian-temp-${file.path.replace(/[/\\]/g, "_")}-${Date.now()}.pdf`),
        );
        console.debug("tempFiles", tempFiles);

        await printDocs({ docs, outfiles: tempFiles, cb: renderCanvas, onlyPreview: true });

        pdfCaches = { ...pdfCaches, [key]: tempFiles };
      } else {
        console.debug(key, pdfCaches[key]);
        for (const file of pdfCaches[key]) {
          await renderCanvas(file);
        }
      }

      canvasDocs = canvasDocs.slice(0, numPages);

      console.debug("loaded tmp canvas pages:", numPages);
    } finally {
      rendering = false;
    }
  }

  export function handleOpenDevTools() {
    // @ts-ignore
    const c = document.win.electron.remote.getCurrentWebContents();
    c.openDevTools();
  }

  async function toggleModel(model: string) {
    if (model === "pdf") {
      isPDF = true;
      await renderPdf();
      rendering = false;
    } else {
      isPDF = false;
    }
  }

  $effect(() => {
    const current = $state.snapshot(config);
    const changes = [];

    const keys = [
      "pageSize",
      "scale",
      "landscape",
      "marginBottom",
      "marginLeft",
      "marginRight",
      "marginTop",
      "marginType",
      "displayHeader",
      "displayFooter",
      "showTitle",
      "watermarkEnabled",
      "watermarkTextOverride",
    ];

    for (const _key of keys) {
      const key = _key as keyof ExportConfigType;
      if (current?.[key] != preConfig?.[key]) {
        changes.push({ key, oldValue: preConfig[key], newValue: current[key] });
      }
    }

    if (changes.length == 0) {
      return;
    }
    preConfig = current;

    if (!isPDF) return;

    rendering = true;
    const timer = setTimeout(async () => {
      await renderPdf();
      rendering = false;
    }, 300);

    return () => clearTimeout(timer);
  });
</script>

<div class="print-preview">
  <div class="progress">
    {#if autoPreviewSkipped}
      <div class="preview-note">{autoPreviewSkipMessage}</div>
    {/if}
    {#if pdfPreviewLimitMessage}
      <div class="preview-note">{pdfPreviewLimitMessage}</div>
    {/if}
    {#if renderStates.length > 0 && !renderStates.every((item) => item.status)}
      <div>Rendering...</div>
      {#each renderStates as item}
        <div>
          {#if item.status}
            <span use:icon={"check"}></span>
          {:else}
            <span use:icon={"loader"}></span>
          {/if}
          {item.filename}
        </div>
      {/each}
    {/if}
  </div>
  {#if rendering}
    <div class="rendering">
      <span use:icon={"loader"} style="animation: spin 1s linear infinite;max-width:18px;max-height:18px;"></span>
      <span>Rendering</span>
    </div>
  {/if}
  <Switch initialMode="html" onChange={toggleModel}></Switch>
  <div bind:this={previewEl}>
    <div class="preview-wrapper">
      <div class="print-preview-container" style="--modal-scale: {scale};" style:display={isPDF ? "none" : "block"}>
        {#each docs as item, i}
        <div class="print-size" style:visibility={config.pageSize === "Custom" ? "visible" : "hidden"}>
          {previewSizes[i] ? `${previewSizes[i].width}×${previewSizes[i].height}px\n${px2mm(previewSizes[i].width)}×${px2mm(previewSizes[i].height)}mm` : ""}
        </div>
          {#if modal.multiplePdf}
            <div class="filename">{item.file.name}</div>
          {/if}
          <div class="print-preview-item" use:mountNode={item.doc} use:measurePreviewItem={i}></div>
        {/each}
      </div>
      <div style:display={isPDF ? "block" : "none"}>
        {#each canvasDocs as canvas (canvas)}
          <div class="pdf-canvas-page" use:mountCanvas={canvas}></div>
        {/each}
      </div>
    </div>
  </div>
</div>

<style>
  .rendering {
    position: absolute;
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: center;
  }

  .preview-note {
    padding: 8px 10px;
    color: var(--text-muted);
    font-size: var(--font-ui-smaller);
    border-bottom: 1px solid var(--background-modifier-border);
  }
</style>
