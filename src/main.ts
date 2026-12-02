import { App, MarkdownView, Menu, Plugin, type PluginManifest, TFile, TFolder } from "obsidian";
import i18n, { type Lang } from "./i18n";
import { ExportConfigModal, type ExportConfigType } from "./modal";
import ConfigSettingTab from "./setting";
import { traverseFolder } from "./utils";
import {
  DEFAULT_HEADER_FOOTER_SETTINGS,
  mergeHeaderFooterSettings,
  type HeaderFooterSettings,
} from "./headerFooter";
import { DEFAULT_WATERMARK_SETTINGS, mergeWatermarkSettings, type WatermarkSettings } from "./watermark";
const fs = require("fs").promises;
import path from "path";

const isDev = process.env.NODE_ENV === "development";

export interface BetterExportPdfPluginSettings {
  prevConfig?: ExportConfigType;

  showTitle: boolean;
  defaultScale: number;
  maxLevel: string;

  displayHeader: boolean;
  displayFooter: boolean;
  headerTemplate: string;
  footerTemplate: string;
  headerFooter: HeaderFooterSettings;

  watermark: WatermarkSettings;

  printBackground: boolean;
  generateTaggedPDF: boolean;

  displayMetadata: boolean;

  isTimestamp: boolean;
  debug: boolean;
  enabledCss: boolean;
  concurrency: string;
  version: string;
}

const DEFAULT_HEADER_TEMPLATE = `<div style="width: 100vw;font-size:10px;text-align:center;"><span class="title"></span></div>`;
const DEFAULT_FOOTER_TEMPLATE = `<div style="width: 100vw;font-size:10px;text-align:center;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`;

const DEFAULT_SETTINGS: BetterExportPdfPluginSettings = {
  showTitle: true,
  defaultScale: 100,
  maxLevel: "6",

  displayHeader: true,
  displayFooter: true,
  headerTemplate: DEFAULT_HEADER_TEMPLATE,
  footerTemplate: DEFAULT_FOOTER_TEMPLATE,
  headerFooter: { ...DEFAULT_HEADER_FOOTER_SETTINGS },

  watermark: { ...DEFAULT_WATERMARK_SETTINGS },

  printBackground: false,
  generateTaggedPDF: false,

  displayMetadata: false,
  debug: false,
  isTimestamp: false,
  enabledCss: false,
  concurrency: "5",
  version: "2",
};

export default class BetterExportPdfPlugin extends Plugin {
  settings!: BetterExportPdfPluginSettings;
  i18n: Lang;

  constructor(app: App, manifest: PluginManifest) {
    super(app, manifest);
    this.i18n = i18n.current;
  }

  async onload() {
    await this.loadSettings();

    this.registerCommand();
    this.registerSetting();
    this.registerEvents();
  }

  registerCommand() {
    this.addCommand({
      id: "export-current-file-to-pdf",
      name: this.i18n.exportCurrentFile,
      checkCallback: (checking: boolean) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = view?.file;
        if (!file) {
          return false;
        }
        if (checking) {
          return true;
        }
        new ExportConfigModal(this, file).open();

        return true;
      },
    });
    // this.addCommand({
    //   id: "better-export-pdf-local:with-prev-setting",
    //   name: this.i18n.exportCurrentFileWithPrevious,
    //   checkCallback: (checking: boolean) => {
    //     const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    //     const file = view?.file;
    //     if (!file) {
    //       return false;
    //     }
    //     if (checking) {
    //       return true;
    //     }
    //     new ExportConfigModal(this, file, this.settings?.prevConfig).open();

    //     return true;
    //   },
    // });
  }

  registerSetting() {
    // This adds a settings tab so the user can configure various aspects of the plugin
    this.addSettingTab(new ConfigSettingTab(this.app, this));
  }

  registerEvents() {
    // Register the Export As HTML button in the file menu
    this.registerEvent(
      (this.app.workspace.on as any)("file-menu", (menu: Menu, file: TFile | TFolder) => {
        let title = file instanceof TFolder ? "Export folder to PDF" : "Better Export PDF";
        if (isDev) {
          title = `${title} (dev)`;
        }

        menu.addItem((item) => {
          item
            .setTitle(title)
            .setIcon("download")
            .setSection("action")
            .onClick(async () => {
              new ExportConfigModal(this, file).open();
            });
        });
      }),
    );
    this.registerEvent(
      (this.app.workspace.on as any)("file-menu", (menu: Menu, file: TFile | TFolder) => {
        if (file instanceof TFolder) {
          let title = "Export to PDF...";
          if (isDev) {
            title = `${title} (dev)`;
          }
          menu.addItem((item) => {
            item.setTitle(title).setIcon("lucide-folder-down").setSection("action");
            // @ts-ignore
            const subMenu: Menu = item.setSubmenu();
            subMenu.addItem((item) =>
              item
                .setTitle("Export each file to PDF")
                .setIcon("lucide-file-stack")
                .onClick(async () => {
                  new ExportConfigModal(this, file, true).open();
                }),
            );
            subMenu.addItem((item) =>
              item
                .setTitle("Generate TOC.md file")
                .setIcon("lucide-file-text")
                .onClick(async () => {
                  await this.generateToc(file);
                }),
            );
          });
        }
      }),
    );
  }

  async generateToc(root: TFolder | TFile) {
    // @ts-ignore
    const basePath = this.app.vault.adapter.basePath;
    const toc = path.join(basePath, root.path, "_TOC_.md");
    const content = `---\ntoc: true\ntitle: ${root.name}\n---\n`;
    await fs.writeFile(toc, content);
    if (root instanceof TFolder) {
      const files = traverseFolder(root);
      for (const file of files) {
        if (file.name == "_TOC_.md") {
          continue;
        }
        await fs.appendFile(toc, `[[${file.path}]]\n`);
      }
    }
  }

  onunload() {}
  async loadSettings() {
    const loaded = (await this.loadData()) as Partial<BetterExportPdfPluginSettings> | null;
    const merged = Object.assign({}, DEFAULT_SETTINGS, loaded ?? {});

    const hasExplicitHeaderFooter = Boolean(loaded && "headerFooter" in loaded && loaded.headerFooter);
    const headerFooter = mergeHeaderFooterSettings(loaded?.headerFooter);
    if (!hasExplicitHeaderFooter && loaded) {
      const hasCustomHeader =
        typeof loaded.headerTemplate === "string" && loaded.headerTemplate !== DEFAULT_HEADER_TEMPLATE;
      const hasCustomFooter =
        typeof loaded.footerTemplate === "string" && loaded.footerTemplate !== DEFAULT_FOOTER_TEMPLATE;
      if (hasCustomHeader || hasCustomFooter) {
        headerFooter.useCustomHtml = true;
      }
    }

    const rawScale = Number(merged.defaultScale);
    merged.defaultScale = Number.isFinite(rawScale) ? Math.min(200, Math.max(10, Math.round(rawScale))) : 100;
    merged.headerFooter = headerFooter;
    merged.watermark = mergeWatermarkSettings(loaded?.watermark);
    this.settings = merged;
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  changeConfig() {
    // @ts-ignore
    const theme = "obsidian" === this.app.vault?.getConfig("theme");
    if (theme) {
      document.body.addClass("theme-light");
      document.body.removeClass("theme-dark");
    }
    document.body.removeClass("theme-dark");
    const node = document.body.createDiv("print");

    const reset = function () {
      node.detach();
      if (theme) {
        document.body.removeClass("theme-light");
        document.body.addClass("theme-dark");
      }
      // t.hide();
    };
    node.addEventListener("click", reset);

    const el = document.body.createDiv("print");

    const el2 = el.createDiv("markdown-preview-view markdown-rendered");

    // @ts-ignore
    el2.toggleClass("rtl", this.app.vault.getConfig("rightToLeft"));
    // @ts-ignore
    el2.toggleClass("show-frontmatter", this.app.vault.getConfig("showFrontmatter"));

    el2.createEl("h1", {
      text: "xxxxx", // a.basename
    });
  }
}
