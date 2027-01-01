import {
  App,
  Notice,
  PluginSettingTab,
  Setting,
  SliderComponent,
  setIcon,
  type SettingDefinitionItem,
} from "obsidian";
import { t } from "./i18n";
import type MediaSpeedEnhancerPlugin from "./main";
import {
  DEFAULT_CUSTOM_SPEEDS,
  MIN_DURATION_MAX,
  MIN_DURATION_MIN,
  SKIP_MAX,
  SKIP_MIN,
  SPEED_MAX,
  SPEED_MIN,
  analyzeCustomSpeedsInput,
  formatCustomSpeeds,
  normalizeMinDurationSeconds,
  normalizeSkipSeconds,
  normalizeTempSpeed,
  parseCustomSpeeds,
} from "./src/speed";

/**
 * 插件设置接口。
 *
 * 阅读顺序：自上而下，每个功能都按"名称 + 描述 + 控件 + 还原"四列展示。
 * - tempSpeed: 按住倍速按钮触发时的临时 playbackRate
 * - customSpeeds: 调整倍速菜单中可选的永久倍速列表
 * - enableTouchOptimization: 启用 pointer events 适配触屏
 * - toolbarAutoHide: 工具栏是否仅在 hover 时显示功能按钮；关闭则始终展开
 * - skipSeconds: 后退/前进按钮的秒数
 * - globalSync: 全局倍速同步——开启后调整任意音频的倍速会同步到所有音频
 * - enableMinDuration: 启用最短时长过滤
 * - minDurationSeconds: 最短时长阈值，低于此值的音频不注入按钮
 * - enabledButtons: 每个功能按钮是否启用
 * - buttonOrder: 功能按钮显示顺序
 * - buttonOpacity: 按钮背景透明度（0~100，0=透明，100=实色）
 * - buttonHoverOpacity: 按钮 hover 时的背景透明度（0~100）
 */

/**
 * 按钮 ID 类型（用于 enabledButtons + buttonOrder）
 * - anchor 总是显示，不在此处配置
 */
export type ButtonId = "skipBack" | "skipForward" | "holdSpeed" | "playPause";

/**
 * 按钮元数据：显示名称、默认启用状态
 */
export interface ButtonMeta {
  id: ButtonId;
  name: string;
  defaultEnabled: boolean;
}

export const BUTTON_META: ButtonMeta[] = [
  {
    id: "skipBack",
    name: t("btnSkipBack"),
    defaultEnabled: true,
  },
  {
    id: "skipForward",
    name: t("btnSkipFwd"),
    defaultEnabled: true,
  },
  {
    id: "holdSpeed",
    name: t("btnTempSpeed"),
    defaultEnabled: true,
  },
  {
    id: "playPause",
    name: t("btnPlayPause"),
    defaultEnabled: false,
  },
];

export interface MediaSpeedEnhancerSettings {
  tempSpeed: number;
  customSpeeds: number[];
  enableTouchOptimization: boolean;
  toolbarAutoHide: boolean;
  skipSeconds: number;
  globalSync: boolean;
  enableMinDuration: boolean;
  minDurationSeconds: number;
  /** v1.0.38: 启用顺序播放——音频 ended 后自动播放同 Markdown 中的下一个 */
  enableSequentialPlay: boolean;
  /** v1.0.38: 切换音频时播放短促提示音 */
  sequentialPlayTone: boolean;
  enabledButtons: Record<ButtonId, boolean>;
  buttonOrder: ButtonId[];
  buttonOpacity: number;
  buttonHoverOpacity: number;
}

export const DEFAULT_SETTINGS: MediaSpeedEnhancerSettings = {
  tempSpeed: 2.0,
  customSpeeds: [...DEFAULT_CUSTOM_SPEEDS],
  enableTouchOptimization: true,
  toolbarAutoHide: true,
  skipSeconds: 5,
  globalSync: false,
  enableMinDuration: false,
  minDurationSeconds: 30,
  enableSequentialPlay: false,
  sequentialPlayTone: true,
  enabledButtons: Object.fromEntries(
    BUTTON_META.map((b) => [b.id, b.defaultEnabled])
  ) as Record<ButtonId, boolean>,
  buttonOrder: BUTTON_META.map((b) => b.id),
  buttonOpacity: 10,
  buttonHoverOpacity: 16,
};

// parseCustomSpeeds / formatCustomSpeeds 已移到 src/speed.ts（纯逻辑，便于单测）。

/**
 * 设置页面：自上而下连贯阅读。
 *  1. 按钮（无分组标题）- 按钮列表 / 跳转秒数 / 按钮背景透明度 / 悬停透明度
 *  2. 倍速             - 临时加速倍数 / 自定义倍速列表 / 全局倍速同步
 *  3. 工具栏           - 自动隐藏 / 最短时长过滤 / 顺序播放 / 触摸优化
 *
 * ## 唯一渲染路径：声明式设置
 *
 * 本插件 minAppVersion 为 1.13.0，设置页只走 {@link getSettingDefinitions} ——
 * 声明式 API 除了渲染设置，还把每一项登记进 Obsidian 的设置搜索。
 * 命令式 `display()` 路径已删除（它只为旧版本存在）。
 */
export class MediaSpeedEnhancerSettingTab extends PluginSettingTab {
  private readonly plugin: MediaSpeedEnhancerPlugin;

  // 按钮列表容器引用：用于"还原默认"时仅刷新列表，不重渲染整页。
  private buttonListContainer: HTMLElement | null = null;

  constructor(app: App, plugin: MediaSpeedEnhancerPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  // ===========================================================================
  // 声明式路径（Obsidian 1.13+）
  // ===========================================================================

  /**
   * 声明式设置定义。
   *
   * **分组标题不重复插件名** —— 商店审查明确要求
   * 「设置标题里不要包含插件名」（1.0.42 因此被下架）。
   * 这里的 heading 都是功能分类名（按钮 / 倍速 / 跳转 / 工具栏 / 兼容性），
   * 不是插件名。
   *
   * `searchable: false` 用在「按钮列表」上：它是一个可拖拽的自定义渲染块，
   * 没有单一名称可搜，让它进搜索反而会匹配出噪声。
   *
   * ## 「按钮列表」为什么是一个自定义 render 块
   *
   * 按钮列表（排序 + 勾选启用）没有单一名称可搜，所以 `searchable: false`，
   * 作为 `render` 自定义块挂进声明式定义，由 {@link renderButtonList} 绘制。
   */
  getSettingDefinitions(): SettingDefinitionItem[] {
    // 供插件 CSS 限定作用域（校验错误、禁用开关等）。
    if (this.containerEl) this.containerEl.addClass("mse-settings-tab");
    return [
      {
        // Wave 2：第一个分区不加标题。按钮列表与跳转秒数、按钮外观同属「按钮」。
        type: "group",
        items: [
          {
            name: t("headingButtonList"),
            desc: t("dragHint"),
            searchable: false,
            render: (setting: Setting) => {
              this.renderButtonListBlock(setting);
            },
          },
          {
            name: t("labelSkipSeconds"),
            desc: t("descSkipSeconds"),
            control: {
              key: "skipSeconds",
              type: "number",
              step: 1,
              defaultValue: DEFAULT_SETTINGS.skipSeconds,
              validate: (value: number) =>
                this.validateSpeed(value, SKIP_MIN, SKIP_MAX, 1),
              // 两个跳转按钮都关掉时，跳转秒数就没有意义。
              disabled: () =>
                !this.plugin.settings.enabledButtons.skipBack &&
                !this.plugin.settings.enabledButtons.skipForward,
            },
          },
          {
            name: t("labelBgOpacity"),
            desc: t("descBgOpacity"),
            render: (setting: Setting) => {
              this.renderOpacityRow(setting, "buttonOpacity");
            },
          },
          {
            name: t("labelHoverOpacity"),
            desc: t("descHoverOpacity"),
            render: (setting: Setting) => {
              this.renderOpacityRow(setting, "buttonHoverOpacity");
            },
          },
        ],
      },
      {
        type: "group",
        heading: t("headingSpeed"),
        items: [
          {
            name: t("labelTempSpeed"),
            desc: t("descTempSpeed"),
            control: {
              key: "tempSpeed",
              type: "number",
              step: 0.25,
              defaultValue: DEFAULT_SETTINGS.tempSpeed,
              validate: (value: number) =>
                this.validateSpeed(value, SPEED_MIN, SPEED_MAX, 0.25),
              // 「按住临时加速」按钮被关掉时，临时加速倍数这一项就没有意义。
              // 声明式路径没有「拿到 Setting 引用再 setDisabled」的位置，
              // 用 control.disabled 谓词表达 —— 它在每次渲染时求值。
              disabled: () => !this.plugin.settings.enabledButtons.holdSpeed,
            },
          },
          {
            name: t("labelCustomSpeeds"),
            desc: t("descCustomSpeeds", { min: SPEED_MIN, max: SPEED_MAX }),
            render: (setting: Setting) => {
              this.renderCustomSpeedsBlock(setting);
            },
          },
          {
            name: t("labelGlobalSync"),
            desc: t("descGlobalSync"),
            control: {
              key: "globalSync",
              type: "toggle",
              defaultValue: DEFAULT_SETTINGS.globalSync,
            },
          },
        ],
      },
      {
        type: "group",
        heading: t("headingToolbar"),
        items: [
          {
            name: t("labelAutoHide"),
            desc: t("descAutoHide"),
            control: {
              key: "toolbarAutoHide",
              type: "toggle",
              defaultValue: DEFAULT_SETTINGS.toolbarAutoHide,
            },
          },
          {
            name: t("labelMinDuration"),
            desc: t("descMinDuration"),
            control: {
              key: "enableMinDuration",
              type: "toggle",
              defaultValue: DEFAULT_SETTINGS.enableMinDuration,
            },
          },
          {
            name: t("labelMinDurationSeconds"),
            desc: t("descMinDurationSeconds"),
            control: {
              key: "minDurationSeconds",
              type: "number",
              step: 1,
              defaultValue: DEFAULT_SETTINGS.minDurationSeconds,
              validate: (value: number) =>
                this.validateSpeed(value, MIN_DURATION_MIN, MIN_DURATION_MAX, 1),
              // 最短时长过滤没开时，阈值没有意义。
              disabled: () => !this.plugin.settings.enableMinDuration,
            },
          },
          {
            name: t("labelAutoPlayNext"),
            desc: t("descAutoPlayNext"),
            control: {
              key: "enableSequentialPlay",
              type: "toggle",
              defaultValue: DEFAULT_SETTINGS.enableSequentialPlay,
            },
          },
          {
            name: t("labelSwitchChime"),
            desc: t("descSwitchChime"),
            control: {
              key: "sequentialPlayTone",
              type: "toggle",
              defaultValue: DEFAULT_SETTINGS.sequentialPlayTone,
              // 顺序播放没开时，切换提示音没有意义。
              disabled: () => !this.plugin.settings.enableSequentialPlay,
            },
          },
          {
            name: t("labelTouch"),
            desc: t("descTouch"),
            control: {
              key: "enableTouchOptimization",
              type: "toggle",
              defaultValue: DEFAULT_SETTINGS.enableTouchOptimization,
            },
          },
        ],
      },
    ];
  }

  /** 声明式控件的取值：统一从 plugin.settings 读 */
  override getControlValue(key: string): unknown {
    const settings = this.plugin.settings as unknown as Record<string, unknown>;
    // customSpeeds 在设置里是 number[]，但声明式 textarea 控件要的是文本。
    if (key === "customSpeedsText") {
      return formatCustomSpeeds(settings.customSpeeds as number[]);
    }
    return settings[key];
  }

  /**
   * 声明式控件的写入：赋值 + 副作用 + 持久化。
   *
   * 副作用集中在这里 —— 声明式 API 的所有控件共用这一个出口，
   * 所以「改了设置要做什么」只有一处实现，不会像命令式那样散落在
   * 每个 onChange 里。
   */
  override async setControlValue(key: string, value: unknown): Promise<void> {
    const settings = this.plugin.settings as unknown as Record<string, unknown>;
    let customSpeedsSaved = false;

    switch (key) {
      case "tempSpeed": {
        // 归一化走 src/speed.ts 的纯函数（被单测覆盖），不另写一份内联校验
        const num = normalizeTempSpeed(value, DEFAULT_SETTINGS.tempSpeed);
        settings.tempSpeed = num;
        break;
      }
      case "customSpeedsText": {
        // 文本 → 倍速列表：解析、过滤非法值、去重、排序
        //
        // 只接受字符串：textarea 控件的值一定是字符串。
        // 用 `String(value ?? "")` 会在 value 是对象时得到 "[object Object]" ——
        // 官方 eslint 规则 @typescript-eslint/no-base-to-string 会报出来，
        // 而且那种值本身也没有意义。
        const parsed = parseCustomSpeeds(typeof value === "string" ? value : "");
        settings.customSpeeds = parsed;
        customSpeedsSaved = true;
        break;
      }
      case "skipSeconds": {
        const num = normalizeSkipSeconds(value, DEFAULT_SETTINGS.skipSeconds);
        settings.skipSeconds = num;
        break;
      }
      case "minDurationSeconds": {
        const num = normalizeMinDurationSeconds(
          value,
          DEFAULT_SETTINGS.minDurationSeconds
        );
        settings.minDurationSeconds = num;
        break;
      }
      case "globalSync":
        settings.globalSync = Boolean(value);
        break;
      case "toolbarAutoHide":
        settings.toolbarAutoHide = Boolean(value);
        break;
      case "enableMinDuration":
        settings.enableMinDuration = Boolean(value);
        break;
      case "enableSequentialPlay":
        settings.enableSequentialPlay = Boolean(value);
        break;
      case "sequentialPlayTone":
        settings.sequentialPlayTone = Boolean(value);
        break;
      case "enableTouchOptimization":
        settings.enableTouchOptimization = Boolean(value);
        break;
      default:
        settings[key] = value;
        break;
    }

    await this.plugin.saveSettings();

    if (customSpeedsSaved) {
      new Notice(t("noticeCustomSpeedsSaved"));
    }
    if (key === "enableSequentialPlay" && this.plugin.settings.enableSequentialPlay) {
      new Notice(t("noticeSequentialEnabled"));
    }

    // 需要立刻反映到已注入的工具栏上的设置：
    // 按钮 label 会用新的 skipSeconds，外观用新的透明度。
    if (key === "skipSeconds" || key === "toolbarAutoHide" || key === "globalSync") {
      await this.plugin.refreshAllToolbars();
    }
    if (key === "skipSeconds" && this.buttonListContainer) {
      // 按钮列表行里的说明含「后退 N 秒 / 前进 N 秒」，同步刷新
      this.renderButtonList(this.buttonListContainer);
    }

    // 两个父开关会改变子项的 disabled 谓词：
    // enableMinDuration → 最短时长秒数；enableSequentialPlay → 切换提示音。
    // 不刷新的话，关掉父开关后子项仍然可编辑。
    if (key === "enableMinDuration" || key === "enableSequentialPlay") {
      this.refreshDomState();
    }
  }

  /**
   * 数值控件的校验：越界时给出提示，而不是默默改掉用户输入。
   *
   * 返回空字符串表示接受；返回非空字符串会被 Obsidian 显示在控件下方。
   */
  private validateSpeed(
    value: number,
    min: number,
    max: number,
    step?: number
  ): string | void {
    if (!Number.isFinite(value)) return t("errNotANumber");
    if (value < min || value > max) {
      return step !== undefined
        ? t("errOutOfRangeStep", { min, max, step })
        : t("errOutOfRange", { min, max });
    }
    return undefined;
  }

  /**
   * 自定义倍速列表的内联错误文案：列出全部非法行并说明未保存。
   * 返回空字符串表示输入合法。
   */
  private customSpeedsErrorMessage(input: string): string {
    const analysis = analyzeCustomSpeedsInput(input);
    if (analysis.invalidLines.length > 0) {
      const lines = analysis.invalidLines
        .map((item) =>
          t("errCustomSpeedLineItem", { line: item.line, value: item.value })
        )
        .join(t("listSeparator"));
      return t("errCustomSpeedsInvalid", {
        lines,
        min: SPEED_MIN,
        max: SPEED_MAX,
      });
    }
    if (analysis.validCount === 0) return t("errCustomSpeedsEmpty");
    return "";
  }

  /**
   * 自定义倍速列表自定义块：名称/说明在上、整宽 textarea 在下，
   * 输入时内联列出全部非法行，离开输入框且合法时保存并 Toast 反馈。
   */
  private renderCustomSpeedsBlock(setting: Setting): void {
    setting.settingEl.addClass("mse-custom-speeds-block");
    const initialText = formatCustomSpeeds(this.plugin.settings.customSpeeds);
    let lastSavedText = initialText;

    const textarea = setting.controlEl.createEl("textarea", {
      cls: "mse-custom-speeds-input",
      attr: {
        rows: "15",
        spellcheck: "false",
        "aria-label": t("labelCustomSpeeds"),
      },
    });
    textarea.value = initialText;

    const errorEl = setting.controlEl.createDiv({
      cls: "mse-custom-speeds-error",
      attr: { role: "alert", "aria-live": "polite" },
    });
    const errorId = "mse-custom-speeds-error";
    errorEl.id = errorId;
    textarea.setAttribute("aria-describedby", errorId);

    const showError = (message: string) => {
      errorEl.setText(message);
      errorEl.classList.toggle(
        "mse-custom-speeds-error--visible",
        message.length > 0
      );
      textarea.setAttribute("aria-invalid", message.length > 0 ? "true" : "false");
    };

    const validateInput = () => {
      const message = this.customSpeedsErrorMessage(textarea.value);
      showError(message);
      return message.length === 0;
    };

    textarea.addEventListener("input", () => {
      validateInput();
    });

    const persist = async () => {
      if (!validateInput()) return;
      const text = textarea.value;
      if (text === lastSavedText) return;
      const parsed = parseCustomSpeeds(text);
      this.plugin.settings.customSpeeds = parsed;
      await this.plugin.saveSettings();
      const normalized = formatCustomSpeeds(parsed);
      textarea.value = normalized;
      lastSavedText = normalized;
      new Notice(t("noticeCustomSpeedsSaved"));
    };

    textarea.addEventListener("blur", () => {
      void persist();
    });
    textarea.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void persist();
        textarea.blur();
      }
    });

    // 初始值若来自旧数据不合法（正常不会），立即显示并说明未保存。
    validateInput();
  }

  /**
   * 「按钮外观」的一行：背景透明度 / 悬停背景透明度。
   *
   * 用 render 而不是 control：滑块需要**实时**更新 CSS 变量
   * （--mse-btn-opacity / --mse-btn-hover-opacity），
   * 而声明式的 slider 控件没有「拖动中」回调。
   *
   * 两个滑块现在各占一个普通设置行（名称左、控件右），
   * 不再嵌在自绘子标题和嵌套 Setting 里；因此它们默认进入设置搜索。
   */
  private renderOpacityRow(
    setting: Setting,
    settingKey: "buttonOpacity" | "buttonHoverOpacity"
  ): void {
    // CSS 变量必须在渲染时初始化，否则用户拿不到自己设的透明度。
    this.applyOpacityVariables();
    this.attachOpacitySlider(
      setting,
      this.plugin.settings[settingKey],
      settingKey,
      (v) => {
        this.plugin.settings[settingKey] = v;
        this.applyOpacityVariables();
      }
    );
  }

  /**
   * 把当前透明度设置写进 CSS 变量。
   *
   * 委托给插件的 {@link MediaSpeedEnhancerPlugin.applyAppearance} ——
   * 插件加载时已经写过一次，这里只在用户改值时补一次。
   * 单一出口，避免两处各写一遍换算逻辑。
   */
  private applyOpacityVariables(): void {
    this.plugin.applyAppearance();
  }

  /**
   * 声明式路径里的「按钮列表」自定义块。
   *
   * 列表实现集中在 {@link renderButtonList}。
   *
   * 内容画进 `setting.controlEl`，不是 `setting.settingEl`：
   * Obsidian 的 Setting 结构是 `settingEl > (infoEl, controlEl)`，
   * `settingEl.empty()` 会把 controlEl 一起清掉（脱离 DOM）。
   */
  private renderButtonListBlock(setting: Setting): void {
    setting.setClass("mse-button-list-block");
    // 自定义块要占满整行，所以清掉默认的名称与描述 ——
    // 说明文字画进正文区的 footer 行。
    setting.infoEl.empty();
    const container = setting.controlEl.createDiv({ cls: "mse-button-list-wrap" });
    // 让「重置」按钮能只刷新列表（container 必须在渲染时登记）。
    this.buttonListContainer = container;
    this.renderButtonList(container);
  }

  private buttonDescription(id: ButtonId): string {
    switch (id) {
      case "skipBack":
        return t("btnSkipBackDesc", { seconds: this.plugin.settings.skipSeconds });
      case "skipForward":
        return t("btnSkipFwdDesc", { seconds: this.plugin.settings.skipSeconds });
      case "holdSpeed":
        return t("btnTempSpeedDesc");
      case "playPause":
        return t("btnPlayPauseDesc");
    }
  }

  /**
   * 渲染按钮列表（拖拽 + 上移/下移按钮 + 启用 + 列表底部"重置"按钮）。
   *
   * 拖拽只是桌面快捷路径：键盘用户与触摸设备无法触发 HTML5 拖拽，
   * 因此每一行都提供可聚焦的上移 / 下移按钮（44×44 触控目标）。
   * 列表被独立容器包裹，因此可以从外部重复调用而不会清掉其它设置项。
   */
  private renderButtonList(container: HTMLElement): void {
    container.empty();
    const list = container.createDiv({ cls: "mse-button-order-list" });
    let dragSrcId: ButtonId | null = null;
    const orderRows: Map<ButtonId, HTMLElement> = new Map();
    const orderMoves: Map<
      ButtonId,
      { up: HTMLButtonElement; down: HTMLButtonElement }
    > = new Map();
    const order = this.plugin.settings.buttonOrder;

    for (let rowIndex = 0; rowIndex < order.length; rowIndex++) {
      const id = order[rowIndex];
      const meta = BUTTON_META.find((b) => b.id === id);
      if (!meta) continue;

      const row = list.createDiv({
        cls: "mse-button-order-row",
        attr: { "data-button-id": id },
      });
      const toggleId = `mse-button-toggle-${id}`;
      const handle = row.createSpan({
        cls: "mse-button-order-handle",
        attr: { "aria-hidden": "true", draggable: "true" },
      });
      setIcon(handle, "grip-vertical");

      const copy = row.createEl("label", {
        cls: "mse-button-order-copy",
        attr: { for: toggleId },
      });
      copy.createSpan({ text: meta.name, cls: "mse-button-order-label" });
      copy.createSpan({
        text: this.buttonDescription(id),
        cls: "mse-button-order-desc",
      });

      const moveWrap = row.createDiv({ cls: "mse-button-order-move" });
      const upBtn = moveWrap.createEl("button", {
        cls: "mse-order-btn mse-order-up",
        attr: {
          type: "button",
          "aria-label": t("moveUpAria", { name: meta.name }),
        },
      });
      setIcon(upBtn, "chevron-up");
      upBtn.disabled = rowIndex === 0;
      upBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.moveButtonBy(id, -1, list, orderRows, orderMoves);
      });
      const downBtn = moveWrap.createEl("button", {
        cls: "mse-order-btn mse-order-down",
        attr: {
          type: "button",
          "aria-label": t("moveDownAria", { name: meta.name }),
        },
      });
      setIcon(downBtn, "chevron-down");
      downBtn.disabled = rowIndex === order.length - 1;
      downBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.moveButtonBy(id, 1, list, orderRows, orderMoves);
      });
      orderMoves.set(id, { up: upBtn, down: downBtn });

      // 44×44 触控区包住原生复选框（复选框本身保持原生 18px 视觉）。
      const toggleHit = row.createEl("label", {
        cls: "mse-button-order-toggle-hit",
      });
      const toggle = toggleHit.createEl("input", {
        type: "checkbox",
        cls: "mse-button-order-toggle",
        attr: {
          id: toggleId,
          "aria-label": t("enableBtnAria", { name: meta.name }),
        },
      });
      toggle.checked = this.plugin.settings.enabledButtons[id];
      this.applyButtonRowState(row, toggle.checked);

      toggle.addEventListener("click", (e) => e.stopPropagation());
      toggle.addEventListener("change", () => {
        void this.onButtonToggleChanged(id, toggle, row);
      });

      // 只有左侧手柄是拖拽入口；整行不再是抓手，避免在复选框/排序按钮上误触拖拽。
      handle.addEventListener("dragstart", (e) => {
        dragSrcId = id;
        row.classList.add("mse-dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", id);
        }
      });
      handle.addEventListener("dragend", () => {
        row.classList.remove("mse-dragging");
        dragSrcId = null;
        list.querySelectorAll(".mse-drag-over").forEach((el) =>
          el.classList.remove("mse-drag-over")
        );
      });
      row.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        row.classList.add("mse-drag-over");
      });
      row.addEventListener("dragleave", () => row.classList.remove("mse-drag-over"));
      row.addEventListener("drop", (e) => {
        e.preventDefault();
        row.classList.remove("mse-drag-over");
        const fallback = e.dataTransfer?.getData("text/plain") as ButtonId | "";
        const src = dragSrcId ?? (fallback || null);
        if (!src || src === id) return;
        const newOrder = [...this.plugin.settings.buttonOrder];
        const srcIdx = newOrder.indexOf(src);
        const dstIdx = newOrder.indexOf(id);
        if (srcIdx < 0 || dstIdx < 0) return;
        newOrder.splice(srcIdx, 1);
        newOrder.splice(dstIdx, 0, src);
        this.plugin.settings.buttonOrder = newOrder;
        void this.persistButtonOrder(newOrder, list, orderRows, orderMoves);
      });

      orderRows.set(id, row);
    }

    // 列表底部：与列表同属一张卡片；两次点击确认，3 秒无操作复原。
    const footerWrap = list.createDiv({ cls: "mse-button-order-footer" });
    const footer = new Setting(footerWrap).setName(t("dragHint"));
    let resetArmed = false;
    let resetTimer: number | null = null;
    footer.addButton((btn) => {
      const disarm = () => {
        resetArmed = false;
        if (resetTimer !== null) {
          window.clearTimeout(resetTimer);
          resetTimer = null;
        }
        btn.setButtonText(t("reset"));
      };
      btn.setButtonText(t("reset")).onClick(async () => {
        if (!resetArmed) {
          resetArmed = true;
          btn.setButtonText(t("confirmReset"));
          resetTimer = window.setTimeout(disarm, 3000);
          return;
        }
        disarm();
        this.plugin.settings.buttonOrder = BUTTON_META.map((b) => b.id);
        this.plugin.settings.enabledButtons = Object.fromEntries(
          BUTTON_META.map((b) => [b.id, b.defaultEnabled])
        ) as Record<ButtonId, boolean>;
        await this.plugin.saveSettings();
        await this.plugin.refreshAllToolbars();
        // 仅刷新列表 + 依赖项状态，避免触发整页重建导致滚动复位。
        if (this.buttonListContainer) {
          this.renderButtonList(this.buttonListContainer);
        }
        // 按钮开关会改变若干 control 的 disabled 谓词，
        // 必须让框架重新求值。不调用的话，「按住临时加速」关掉后
        // 「临时加速倍数」这一项仍然是可编辑的。
        this.refreshDomState();
      });
    });
    // 隐藏 footer 的左侧文字由 CSS 完成（.mse-footer-row .setting-item-info），
    // 让"重置"按钮单独呈现
    footer.settingEl.classList.add("mse-footer-row");
  }

  private applyButtonRowState(row: HTMLElement, enabled: boolean): void {
    row.classList.toggle("mse-button-order-row--disabled", !enabled);
  }

  /** 勾选/取消功能按钮：保存设置、重建工具栏，并刷新行状态与联动设置项。 */
  private async onButtonToggleChanged(
    id: ButtonId,
    toggle: HTMLInputElement,
    row: HTMLElement
  ): Promise<void> {
    this.plugin.settings.enabledButtons[id] = toggle.checked;
    await this.plugin.saveSettings();
    await this.plugin.refreshAllToolbars();
    this.applyButtonRowState(row, toggle.checked);
    // 重新求值各 control 的 disabled 谓词（按钮开关会改变若干子项可用性）。
    this.refreshDomState();
  }

  /**
   * 键盘 / 触摸排序：把按钮上移或下移一格，焦点留在移动后的按钮上。
   * 到达边界时不做任何事（对应方向按钮此时已 disabled）。
   */
  private async moveButtonBy(
    id: ButtonId,
    delta: -1 | 1,
    list: HTMLElement,
    orderRows: Map<ButtonId, HTMLElement>,
    orderMoves: Map<ButtonId, { up: HTMLButtonElement; down: HTMLButtonElement }>
  ): Promise<void> {
    const newOrder = [...this.plugin.settings.buttonOrder];
    const srcIdx = newOrder.indexOf(id);
    const dstIdx = srcIdx + delta;
    if (srcIdx < 0 || dstIdx < 0 || dstIdx >= newOrder.length) return;
    newOrder[srcIdx] = newOrder[dstIdx];
    newOrder[dstIdx] = id;
    this.plugin.settings.buttonOrder = newOrder;
    await this.persistButtonOrder(newOrder, list, orderRows, orderMoves);

    const moves = orderMoves.get(id);
    const preferred = delta === -1 ? moves?.up : moves?.down;
    const fallback = delta === -1 ? moves?.down : moves?.up;
    const focusTarget =
      preferred && !preferred.disabled
        ? preferred
        : fallback && !fallback.disabled
          ? fallback
          : null;
    if (focusTarget && typeof focusTarget.focus === "function") {
      focusTarget.focus();
    }
  }

  /** 排序落定：保存新顺序、重建工具栏、重排 DOM 行并刷新上下移按钮的禁用态。 */
  private async persistButtonOrder(
    newOrder: ButtonId[],
    list: HTMLElement,
    orderRows: Map<ButtonId, HTMLElement>,
    orderMoves: Map<ButtonId, { up: HTMLButtonElement; down: HTMLButtonElement }>
  ): Promise<void> {
    await this.plugin.saveSettings();
    await this.plugin.refreshAllToolbars();
    for (const bid of newOrder) {
      const r = orderRows.get(bid);
      if (r) list.appendChild(r);
    }
    newOrder.forEach((bid, index) => {
      const moves = orderMoves.get(bid);
      if (!moves) return;
      moves.up.disabled = index === 0;
      moves.down.disabled = index === newOrder.length - 1;
    });
  }

  // ===========================================================================
  // 工具：滑块
  // ===========================================================================

  /**
   * 往一个已存在的 Setting 上挂透明度滑块 + 还原按钮。
   *
   * 声明式路径拿到的是框架已经建好的 Setting ——
   * 在它的 controlEl 里再 new 一个 Setting 会造成嵌套布局。
   * 所以把滑块挂到现成的 Setting 上，而不是新建。
   */
  private attachOpacitySlider(
    setting: Setting,
    initial: number,
    settingKey: "buttonOpacity" | "buttonHoverOpacity",
    onChange: (value: number) => void
  ): void {
    let slider: SliderComponent | null = null;
    setting.addSlider((s) => {
      slider = s;
      s.setLimits(0, 100, 1)
        .setValue(initial)
        .onChange(async (value) => {
          onChange(value);
          await this.plugin.saveSettings();
        });
    });
    setting.addExtraButton((btn) =>
      btn
        .setIcon("rotate-ccw")
        .setTooltip(t("resetTooltip"))
        .onClick(async () => {
          const def = DEFAULT_SETTINGS[settingKey];
          this.plugin.settings[settingKey] = def;
          await this.plugin.saveSettings();
          onChange(def);
          if (slider) slider.setValue(def);
        })
    );
    // 初始值已由 addSlider 回调内的 setValue(initial) 设置
  }


}
