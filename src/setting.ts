import { App, Notice, PluginSettingTab, Setting, TextAreaComponent } from "obsidian";
import i18n, { type Lang } from "./i18n";
import type BetterExportPdfPlugin from "./main";
import { resolveObsidianFontFamily, type HeaderAlign } from "./headerFooter";
import { normalizeImageFileToPngDataUrl, type WatermarkLayout, type WatermarkMode } from "./watermark";

function setAttributes(element: HTMLTextAreaElement, attributes: { [x: string]: string }) {
  for (const key in attributes) {
    element.setAttribute(key, attributes[key]);
  }
}

export default class ConfigSettingTab extends PluginSettingTab {
  plugin: BetterExportPdfPlugin;
  i18n: Lang;

  constructor(app: App, plugin: BetterExportPdfPlugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.i18n = i18n.current;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    const hf = this.plugin.settings.headerFooter;
    const wm = this.plugin.settings.watermark;

    new Setting(containerEl)
      .setName("Better Export PDF Local")
      .setDesc("Local maintained fork with large-document export performance fixes.");

    new Setting(containerEl).setName(this.i18n.settings.version).addDropdown((dropdown) => {
      dropdown
        .addOptions(Object.fromEntries(["1", "2"].map((v) => [v, `v${v}`])))
        .setValue(this.plugin.settings.version)
        .onChange(async (value: string) => {
          this.plugin.settings.version = value;
          await this.plugin.saveSettings();
          updateVersionVisibility(value);
        });
    });

    new Setting(containerEl).setName(this.i18n.settings.showTitle).addToggle((toggle) =>
      toggle
        .setTooltip(this.i18n.settings.showTitle)
        .setValue(this.plugin.settings.showTitle)
        .onChange(async (value) => {
          this.plugin.settings.showTitle = value;
          await this.plugin.saveSettings();
        }),
    );

    new Setting(containerEl).setName(this.i18n.settings.displayHeader).addToggle((toggle) =>
      toggle
        .setTooltip("Display header")
        .setValue(this.plugin.settings.displayHeader)
        .onChange(async (value) => {
          this.plugin.settings.displayHeader = value;
          await this.plugin.saveSettings();
        }),
    );

    new Setting(containerEl).setName(this.i18n.settings.displayFooter).addToggle((toggle) =>
      toggle
        .setTooltip("Display footer")
        .setValue(this.plugin.settings.displayFooter)
        .onChange(async (value) => {
          this.plugin.settings.displayFooter = value;
          await this.plugin.saveSettings();
        }),
    );

    new Setting(containerEl)
      .setName(this.i18n.settings.defaultScale)
      .setDesc(`${this.plugin.settings.defaultScale}%`)
      .addSlider((slider) => {
        slider
          .setLimits(10, 200, 1)
          .setValue(this.plugin.settings.defaultScale)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.defaultScale = value;
            if (this.plugin.settings.prevConfig) {
              this.plugin.settings.prevConfig.scale = value;
            }
            slider.sliderEl.closest(".setting-item")?.querySelector(".setting-item-description")?.setText(`${value}%`);
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName(this.i18n.settings.printBackground)
      .setDesc("Whether to print background graphics")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.printBackground).onChange(async (value) => {
          this.plugin.settings.printBackground = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Generate tagged PDF")
      .setDesc(
        "Whether or not to generate a tagged (accessible) PDF. Defaults to false. As this property is experimental, the generated PDF may not adhere fully to PDF/UA and WCAG standards.",
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.generateTaggedPDF).onChange(async (value) => {
          this.plugin.settings.generateTaggedPDF = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl).setName(this.i18n.settings.maxLevel).addDropdown((dropdown) => {
      dropdown
        .addOptions(Object.fromEntries(["1", "2", "3", "4", "5", "6"].map((level) => [level, `h${level}`])))
        .setValue(this.plugin.settings.maxLevel)
        .onChange(async (value: string) => {
          this.plugin.settings.maxLevel = value;
          await this.plugin.saveSettings();
        });
    });

    new Setting(containerEl)
      .setName(this.i18n.settings.displayMetadata)
      .setDesc("Add frontMatter(title, author, keywords, subject creator, etc) to pdf metadata")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.displayMetadata).onChange(async (value) => {
          this.plugin.settings.displayMetadata = value;
          await this.plugin.saveSettings();
        }),
      );

    // ── Header & Footer Section ────────────────────────────
    new Setting(containerEl).setName(this.i18n.settings.headerFooterHeading).setHeading();

    const detectedFont = resolveObsidianFontFamily(this.app);
    new Setting(containerEl)
      .setName(this.i18n.settings.headerFooterFont)
      .setDesc(`Leave empty to inherit Obsidian font. Detected: ${detectedFont}`)
      .addText((text) => {
        text
          .setPlaceholder("Auto (Obsidian font)")
          .setValue(hf.fontFamily)
          .onChange(async (value) => {
            hf.fontFamily = value;
            await this.plugin.saveSettings();
          });
      });

    const visualHeaderFooterEl = containerEl.createDiv();

    new Setting(visualHeaderFooterEl)
      .setName(this.i18n.settings.headerContent)
      .setDesc("Supports {{title}}, {{date}}, {{author}}, {{pageNumber}}, {{totalPages}} and frontmatter keys")
      .addText((text) => {
        text
          .setPlaceholder("{{title}}")
          .setValue(hf.headerText)
          .onChange(async (value) => {
            hf.headerText = value;
            await this.plugin.saveSettings();
          });
      });

    new Setting(visualHeaderFooterEl)
      .setName(this.i18n.settings.headerFontSize)
      .setDesc(`${hf.headerFontSize} px`)
      .addSlider((slider) => {
        slider
          .setLimits(6, 28, 1)
          .setValue(hf.headerFontSize)
          .setDynamicTooltip()
          .onChange(async (value) => {
            hf.headerFontSize = value;
            slider.sliderEl.closest(".setting-item")?.querySelector(".setting-item-description")?.setText(`${value} px`);
            await this.plugin.saveSettings();
          });
      });

    new Setting(visualHeaderFooterEl).setName(this.i18n.settings.headerAlign).addDropdown((dropdown) => {
      dropdown
        .addOptions({ left: "Left", center: "Center", right: "Right" })
        .setValue(hf.headerAlign)
        .onChange(async (value) => {
          hf.headerAlign = value as HeaderAlign;
          await this.plugin.saveSettings();
        });
    });

    new Setting(visualHeaderFooterEl).setName(this.i18n.settings.headerColor).addColorPicker((picker) => {
      picker.setValue(hf.headerColor).onChange(async (value) => {
        hf.headerColor = value;
        await this.plugin.saveSettings();
      });
    });

    new Setting(visualHeaderFooterEl).setName(this.i18n.settings.showPageNumber).addToggle((toggle) => {
      toggle.setValue(hf.showPageNumber).onChange(async (value) => {
        hf.showPageNumber = value;
        await this.plugin.saveSettings();
      });
    });

    new Setting(visualHeaderFooterEl)
      .setName(this.i18n.settings.footerFontSize)
      .setDesc(`${hf.footerFontSize} px`)
      .addSlider((slider) => {
        slider
          .setLimits(6, 24, 1)
          .setValue(hf.footerFontSize)
          .setDynamicTooltip()
          .onChange(async (value) => {
            hf.footerFontSize = value;
            slider.sliderEl.closest(".setting-item")?.querySelector(".setting-item-description")?.setText(`${value} px`);
            await this.plugin.saveSettings();
          });
      });

    new Setting(visualHeaderFooterEl).setName(this.i18n.settings.footerColor).addColorPicker((picker) => {
      picker.setValue(hf.footerColor).onChange(async (value) => {
        hf.footerColor = value;
        await this.plugin.saveSettings();
      });
    });

    new Setting(visualHeaderFooterEl)
      .setName(this.i18n.settings.footerRightText)
      .setDesc("Shown at the bottom-right corner without shifting center page numbers; supports {{date}}, {{author}}, etc.")
      .addText((text) => {
        text
          .setPlaceholder("e.g. © Site Name")
          .setValue(hf.footerRightText)
          .onChange(async (value) => {
            hf.footerRightText = value;
            await this.plugin.saveSettings();
          });
      });

    new Setting(visualHeaderFooterEl)
      .setName(this.i18n.settings.footerRightFontSize)
      .setDesc(`${hf.footerRightFontSize} px`)
      .addSlider((slider) => {
        slider
          .setLimits(6, 24, 1)
          .setValue(hf.footerRightFontSize)
          .setDynamicTooltip()
          .onChange(async (value) => {
            hf.footerRightFontSize = value;
            slider.sliderEl.closest(".setting-item")?.querySelector(".setting-item-description")?.setText(`${value} px`);
            await this.plugin.saveSettings();
          });
      });

    new Setting(visualHeaderFooterEl).setName(this.i18n.settings.footerRightColor).addColorPicker((picker) => {
      picker.setValue(hf.footerRightColor).onChange(async (value) => {
        hf.footerRightColor = value;
        await this.plugin.saveSettings();
      });
    });

    // ── Watermark Section ──────────────────────────────────
    new Setting(containerEl).setName(this.i18n.settings.watermarkHeading).setHeading();

    new Setting(containerEl).setName(this.i18n.settings.watermarkEnabled).addToggle((toggle) => {
      toggle.setValue(wm.enabled).onChange(async (value) => {
        wm.enabled = value;
        await this.plugin.saveSettings();
      });
    });

    let updateWatermarkVisibility = () => {};

    new Setting(containerEl).setName(this.i18n.settings.watermarkMode).addDropdown((dropdown) => {
      dropdown
        .addOptions({
          text: this.i18n.settings.watermarkModeText,
          logo: this.i18n.settings.watermarkModeLogo,
          "alternate-text-first": this.i18n.settings.watermarkModeAltTextFirst,
          "alternate-logo-first": this.i18n.settings.watermarkModeAltLogoFirst,
        })
        .setValue(wm.mode)
        .onChange(async (value) => {
          wm.mode = value as WatermarkMode;
          updateWatermarkVisibility();
          await this.plugin.saveSettings();
        });
    });

    const textGroupEl = containerEl.createDiv();
    const logoGroupEl = containerEl.createDiv();

    // Text watermark group
    const wmTextSetting = new Setting(textGroupEl)
      .setName(this.i18n.settings.watermarkText)
      .setDesc("Supports multi-line (\\n) and variables: {{title}}, {{date}}, {{author}}, or frontmatter keys");
    wmTextSetting.settingEl.setAttribute("style", "display: grid; grid-template-columns: 1fr;");
    const wmTextArea = new TextAreaComponent(wmTextSetting.controlEl);
    setAttributes(wmTextArea.inputEl, {
      style: "margin-top: 8px; width: 100%; height: 64px;",
      placeholder: "e.g. Learning Notes\nhttps://example.com",
    });
    wmTextArea.setValue(wm.text).onChange(async (value) => {
      wm.text = value;
      await this.plugin.saveSettings();
    });

    new Setting(textGroupEl).setName(this.i18n.settings.watermarkTextLayout).addDropdown((dropdown) => {
      dropdown
        .addOptions({
          tile: this.i18n.settings.watermarkLayoutTile,
          center: this.i18n.settings.watermarkLayoutCenter,
        })
        .setValue(wm.textLayout)
        .onChange(async (value) => {
          wm.textLayout = value as WatermarkLayout;
          updateWatermarkVisibility();
          await this.plugin.saveSettings();
        });
    });

    new Setting(textGroupEl)
      .setName(this.i18n.settings.watermarkFontSize)
      .setDesc(`${wm.fontSize} pt`)
      .addSlider((slider) => {
        slider
          .setLimits(8, 120, 1)
          .setValue(wm.fontSize)
          .setDynamicTooltip()
          .onChange(async (value) => {
            wm.fontSize = value;
            slider.sliderEl.closest(".setting-item")?.querySelector(".setting-item-description")?.setText(`${value} pt`);
            await this.plugin.saveSettings();
          });
      });

    new Setting(textGroupEl).setName(this.i18n.settings.watermarkColor).addColorPicker((picker) => {
      picker.setValue(wm.color).onChange(async (value) => {
        wm.color = value;
        await this.plugin.saveSettings();
      });
    });

    // Logo watermark group
    const logoSetting = new Setting(logoGroupEl)
      .setName(this.i18n.settings.watermarkLogo)
      .setDesc("Supports PNG, JPG, WebP, SVG (normalized as transparent PNG)");

    const logoControlWrap = logoSetting.controlEl.createDiv({ cls: "bep-watermark-logo-control" });
    const previewImg = logoControlWrap.createEl("img", { cls: "bep-watermark-logo-preview" });
    const fileNameEl = logoControlWrap.createSpan({ cls: "bep-watermark-logo-name" });
    const fileInput = logoControlWrap.createEl("input", {
      type: "file",
      attr: { accept: "image/png,image/jpeg,image/webp,image/svg+xml", style: "display:none;" },
    });

    const uploadBtn = logoControlWrap.createEl("button", { text: this.i18n.settings.watermarkLogoUpload });
    const clearBtn = logoControlWrap.createEl("button", { text: this.i18n.settings.watermarkLogoClear });

    const refreshLogoPreview = () => {
      if (wm.logoDataUrl) {
        previewImg.src = wm.logoDataUrl;
        previewImg.hidden = false;
        fileNameEl.setText(wm.logoFileName || "logo.png");
        clearBtn.hidden = false;
      } else {
        previewImg.removeAttribute("src");
        previewImg.hidden = true;
        fileNameEl.setText("No image selected");
        clearBtn.hidden = true;
      }
    };
    refreshLogoPreview();

    uploadBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await normalizeImageFileToPngDataUrl(file);
        wm.logoDataUrl = dataUrl;
        wm.logoFileName = file.name;
        refreshLogoPreview();
        await this.plugin.saveSettings();
      } catch (err) {
        console.error(err);
        new Notice("Failed to load logo image.");
      } finally {
        fileInput.value = "";
      }
    });
    clearBtn.addEventListener("click", async () => {
      wm.logoDataUrl = "";
      wm.logoFileName = "";
      refreshLogoPreview();
      await this.plugin.saveSettings();
    });

    new Setting(logoGroupEl).setName(this.i18n.settings.watermarkLogoLayout).addDropdown((dropdown) => {
      dropdown
        .addOptions({
          tile: this.i18n.settings.watermarkLayoutTile,
          center: this.i18n.settings.watermarkLayoutCenter,
        })
        .setValue(wm.logoLayout)
        .onChange(async (value) => {
          wm.logoLayout = value as WatermarkLayout;
          updateWatermarkVisibility();
          await this.plugin.saveSettings();
        });
    });

    new Setting(logoGroupEl)
      .setName(this.i18n.settings.watermarkLogoWidth)
      .setDesc(`${wm.logoWidth} pt`)
      .addSlider((slider) => {
        slider
          .setLimits(20, 800, 5)
          .setValue(wm.logoWidth)
          .setDynamicTooltip()
          .onChange(async (value) => {
            wm.logoWidth = value;
            slider.sliderEl.closest(".setting-item")?.querySelector(".setting-item-description")?.setText(`${value} pt`);
            await this.plugin.saveSettings();
          });
      });

    new Setting(logoGroupEl)
      .setName(this.i18n.settings.watermarkLogoRandomRotate)
      .setDesc("Randomly tilt logo watermark between -35° and +35° across pages/tiles")
      .addToggle((toggle) => {
        toggle.setValue(wm.logoRandomRotate).onChange(async (value) => {
          wm.logoRandomRotate = value;
          updateWatermarkVisibility();
          await this.plugin.saveSettings();
        });
      });

    // Common watermark appearance
    const initialOpacityPct = Math.round(wm.opacity * 100);
    new Setting(containerEl)
      .setName(this.i18n.settings.watermarkOpacity)
      .setDesc(`${initialOpacityPct}%`)
      .addSlider((slider) => {
        slider
          .setLimits(2, 50, 1)
          .setValue(initialOpacityPct)
          .setDynamicTooltip()
          .onChange(async (value) => {
            wm.opacity = value / 100;
            slider.sliderEl.closest(".setting-item")?.querySelector(".setting-item-description")?.setText(`${value}%`);
            await this.plugin.saveSettings();
          });
      });

    const fixedRotateSetting = new Setting(containerEl)
      .setName(this.i18n.settings.watermarkRotate)
      .setDesc(`${wm.rotate}°`)
      .addSlider((slider) => {
        slider
          .setLimits(-90, 90, 5)
          .setValue(wm.rotate)
          .setDynamicTooltip()
          .onChange(async (value) => {
            wm.rotate = value;
            slider.sliderEl.closest(".setting-item")?.querySelector(".setting-item-description")?.setText(`${value}°`);
            await this.plugin.saveSettings();
          });
      });

    const tileGapGroupEl = containerEl.createDiv();

    new Setting(tileGapGroupEl)
      .setName(this.i18n.settings.watermarkGapX)
      .setDesc(`${wm.gapX} pt`)
      .addSlider((slider) => {
        slider
          .setLimits(20, 600, 10)
          .setValue(wm.gapX)
          .setDynamicTooltip()
          .onChange(async (value) => {
            wm.gapX = value;
            slider.sliderEl.closest(".setting-item")?.querySelector(".setting-item-description")?.setText(`${value} pt`);
            await this.plugin.saveSettings();
          });
      });

    new Setting(tileGapGroupEl)
      .setName(this.i18n.settings.watermarkGapY)
      .setDesc(`${wm.gapY} pt`)
      .addSlider((slider) => {
        slider
          .setLimits(20, 600, 10)
          .setValue(wm.gapY)
          .setDynamicTooltip()
          .onChange(async (value) => {
            wm.gapY = value;
            slider.sliderEl.closest(".setting-item")?.querySelector(".setting-item-description")?.setText(`${value} pt`);
            await this.plugin.saveSettings();
          });
      });

    updateWatermarkVisibility = () => {
      const showText = wm.mode !== "logo";
      const showLogo = wm.mode !== "text";
      const needsTileGap =
        (showText && wm.textLayout === "tile") || (showLogo && wm.logoLayout === "tile");

      textGroupEl.hidden = !showText;
      logoGroupEl.hidden = !showLogo;
      tileGapGroupEl.hidden = !needsTileGap;
      fixedRotateSetting.settingEl.hidden = wm.mode === "logo" && wm.logoRandomRotate;
    };
    updateWatermarkVisibility();

    // ── Advanced Section ───────────────────────────────────
    new Setting(containerEl).setName("Advanced").setHeading();

    let updateHeaderFooterModeVisibility = (_useCustomHtml: boolean) => {};

    new Setting(containerEl)
      .setName(this.i18n.settings.useCustomHtml)
      .setDesc("Enable raw HTML header/footer templates instead of visual settings (Obsidian font is still injected automatically)")
      .addToggle((toggle) => {
        toggle.setValue(hf.useCustomHtml).onChange(async (value) => {
          hf.useCustomHtml = value;
          updateHeaderFooterModeVisibility(value);
          await this.plugin.saveSettings();
        });
      });

    const customTemplateGroupEl = containerEl.createDiv();
    updateHeaderFooterModeVisibility = (useCustomHtml: boolean) => {
      visualHeaderFooterEl.hidden = useCustomHtml;
      customTemplateGroupEl.hidden = !useCustomHtml;
    };
    updateHeaderFooterModeVisibility(hf.useCustomHtml);

    const headerContentAreaSetting = new Setting(customTemplateGroupEl);
    headerContentAreaSetting.settingEl.setAttribute("style", "display: grid; grid-template-columns: 1fr;");
    headerContentAreaSetting
      .setName(this.i18n.settings.headerTemplate)
      .setDesc(
        "HTML template for the print header. " +
          "Should be valid HTML markup with following classes used to inject printing values into them: " +
          'date (formatted print date), title (document title), url (document location), pageNumber (current page number) and totalPages (total pages in the document). For example, <span class="title"></span> would generate span containing the title.',
      );
    const hederContentArea = new TextAreaComponent(headerContentAreaSetting.controlEl);

    setAttributes(hederContentArea.inputEl, {
      style: "margin-top: 12px; width: 100%; height: 6vh;",
    });
    hederContentArea.setValue(this.plugin.settings.headerTemplate).onChange(async (value) => {
      this.plugin.settings.headerTemplate = value;
      await this.plugin.saveSettings();
    });

    const footerContentAreaSetting = new Setting(customTemplateGroupEl);
    footerContentAreaSetting.settingEl.setAttribute("style", "display: grid; grid-template-columns: 1fr;");
    footerContentAreaSetting
      .setName(this.i18n.settings.footerTemplate)
      .setDesc("HTML template for the print footer. Should use the same format as the headerTemplate.");
    const footerContentArea = new TextAreaComponent(footerContentAreaSetting.controlEl);

    setAttributes(footerContentArea.inputEl, {
      style: "margin-top: 12px; width: 100%; height: 6vh;",
    });
    footerContentArea.setValue(this.plugin.settings.footerTemplate).onChange(async (value) => {
      this.plugin.settings.footerTemplate = value;
      await this.plugin.saveSettings();
    });

    new Setting(containerEl)
      .setName(this.i18n.settings.isTimestamp)
      .setDesc("Add timestamp to output file name")
      .addToggle((cb) => {
        cb.setValue(this.plugin.settings.isTimestamp).onChange(async (value) => {
          this.plugin.settings.isTimestamp = value;
          await this.plugin.saveSettings();
        });
      });

    const enabledCssSetting = new Setting(containerEl)
      .setName(this.i18n.settings.enabledCss)
      .setDesc("Select the css snippet that are not enabled")
      .addToggle((cb) => {
        cb.setValue(this.plugin.settings.enabledCss).onChange(async (value) => {
          this.plugin.settings.enabledCss = value;
          await this.plugin.saveSettings();
        });
      });

    const updateVersionVisibility = (version: string) => {
      enabledCssSetting.settingEl.hidden = version !== "1";
    };
    updateVersionVisibility(this.plugin.settings.version);

    new Setting(containerEl)
      .setName(this.i18n.settings.concurrency)
      .setDesc("Limit the number of concurrent renders")
      .addText((cb) => {
        const concurrency = this.plugin.settings?.concurrency;
        cb.setValue(concurrency?.length > 0 ? concurrency : "5").onChange(async (value) => {
          this.plugin.settings.concurrency = value;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl).setName("Debug").setHeading();
    new Setting(containerEl)
      .setName(this.i18n.settings.debugMode)
      .setDesc("This is useful for troubleshooting.")
      .addToggle((cb) => {
        cb.setValue(this.plugin.settings.debug).onChange(async (value) => {
          this.plugin.settings.debug = value;
          await this.plugin.saveSettings();
        });
      });
  }
}
