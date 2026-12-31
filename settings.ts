import {
  App,
  PluginSettingTab,
  Setting,
  SliderComponent,
  requireApiVersion,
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
 * 按钮元数据：显示名称、描述、默认启用状态
 */
export interface ButtonMeta {
  id: ButtonId;
  name: string;
  description: string;
  defaultEnabled: boolean;
}

export const BUTTON_META: ButtonMeta[] = [
  {
    id: "skipBack",
    name: t("btnSkipBack"),
    description: t("btnSkipBackDesc"),
    defaultEnabled: true,
  },
  {
    id: "skipForward",
    name: t("btnSkipFwd"),
    description: t("btnSkipFwdDesc"),
    defaultEnabled: true,
  },
  {
    id: "holdSpeed",
    name: t("btnTempSpeed"),
    description: t("btnTempSpeedDesc"),
    defaultEnabled: true,
  },
  {
    id: "playPause",
    name: t("btnPlayPause"),
    description: t("btnPlayPauseDesc"),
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
  buttonOpacity: 6,
  buttonHoverOpacity: 16,
};

// parseCustomSpeeds / formatCustomSpeeds 已移到 src/speed.ts（纯逻辑，便于单测）。

/**
 * 设置页面：自上而下连贯阅读。
 *  1. 按钮     - 按钮列表（拖拽 + 启用）+ 按钮外观
 *  2. 倍速     - 临时倍速 / 自定义倍速 / 全局倍速同步
 *  3. 跳转     - 后退/前进秒数
 *  4. 工具栏   - 自动隐藏 / 最短时长过滤
 *  5. 兼容性   - 触摸优化
 *
 * ## 两个渲染器，一份 schema
 *
 *   - {@link getSettingDefinitions} —— 声明式 API，Obsidian 1.13+ 用。
 *     除了渲染设置，还把每一项登记进 Obsidian 的**设置搜索**
 *     （1.13+ 的用户在设置里搜「倍速」能直接定位到本插件）。
 *     没有它，本插件的设置在 1.13+ 的搜索里**完全不出现** ——
 *     Obsidian 商店审查把这条列为 Warning。
 *   - {@link display} —— 命令式 fallback，给 Obsidian 1.5.0–1.12
 *     （本插件的 minAppVersion）用，那些版本没有声明式 API。
 *
 * 1.13+ 一旦 getSettingDefinitions() 返回非空数组，Obsidian 就不再走 display()，
 * 两者不会重复渲染。与同 fleet 的 obsidian-folio 同一套模式。
 */
export class MediaSpeedEnhancerSettingTab extends PluginSettingTab {
  private readonly plugin: MediaSpeedEnhancerPlugin;
  private customSpeedsDraft: string = "";

  // 引用：在 renderSpeedSection / renderSkipSection 里赋值，
  // 用于根据按钮开关切换 enabled/disabled 状态。
  private tempSpeedSetting: Setting | null = null;
  private skipSecondsSetting: Setting | null = null;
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
   * ## 「按钮列表」为什么必须在这里
   *
   * Obsidian 1.13+ 一旦本方法返回非空数组，就**完全不再调用 `display()`**。
   * 所以命令式路径里才有的能力，必须在声明式路径里也有一份，否则
   * 1.13+ 的用户根本看不到它 —— 这是「1.13+ 有、旧版没有」的
   * 最隐蔽一种：旧版用户能用，新版用户不能用。
   *
   * 2026-11-12 实测发现并修复：按钮列表（拖拽排序 + 勾选启用）此前
   * **只存在于命令式路径**，1.13+ 的用户完全无法启用/禁用按钮、
   * 也无法调整顺序。修法是把它作为 `render` 自定义块挂进声明式定义，
   * 两条路径共用同一个 {@link renderButtonList} 实现。
   */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        type: "group",
        heading: t("headingButtons"),
        items: [
          {
            name: t("headingButtonList"),
            desc: t("dragHint"),
            searchable: false,
            render: (setting: Setting) => this.renderButtonListBlock(setting),
          },
          {
            name: t("headingButtonAppearance"),
            desc: t("descBgOpacity"),
            searchable: false,
            render: (setting: Setting) => this.renderAppearanceGroup(setting),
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
              min: SPEED_MIN,
              max: SPEED_MAX,
              step: 0.25,
              defaultValue: DEFAULT_SETTINGS.tempSpeed,
              validate: (value: number) => this.validateSpeed(value, SPEED_MIN, SPEED_MAX),
              // 「按住倍速」按钮被关掉时，临时倍速这一项就没有意义。
              // 声明式路径没有「拿到 Setting 引用再 setDisabled」的位置，
              // 用 control.disabled 谓词表达 —— 它在每次渲染时求值。
              disabled: () => !this.plugin.settings.enabledButtons.holdSpeed,
            },
          },
          {
            name: t("labelCustomSpeeds"),
            desc: t("descCustomSpeeds", { min: SPEED_MIN, max: SPEED_MAX }),
            control: {
              key: "customSpeedsText",
              type: "textarea",
              rows: 10,
              defaultValue: formatCustomSpeeds(DEFAULT_CUSTOM_SPEEDS),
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
        heading: t("headingSkip"),
        items: [
          {
            name: t("labelSkipSeconds"),
            desc: t("descSkipSeconds"),
            control: {
              key: "skipSeconds",
              type: "number",
              min: SKIP_MIN,
              max: SKIP_MAX,
              step: 1,
              defaultValue: DEFAULT_SETTINGS.skipSeconds,
              validate: (value: number) => this.validateSpeed(value, SKIP_MIN, SKIP_MAX),
              // 两个跳转按钮都关掉时，跳转秒数就没有意义。
              disabled: () =>
                !this.plugin.settings.enabledButtons.skipBack &&
                !this.plugin.settings.enabledButtons.skipForward,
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
              min: MIN_DURATION_MIN,
              max: MIN_DURATION_MAX,
              step: 1,
              defaultValue: DEFAULT_SETTINGS.minDurationSeconds,
              validate: (value: number) =>
                this.validateSpeed(value, MIN_DURATION_MIN, MIN_DURATION_MAX),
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
        ],
      },
      {
        type: "group",
        heading: t("headingCompat"),
        items: [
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

    // 需要立刻反映到已注入的工具栏上的设置：
    // 按钮 label 会用新的 skipSeconds，外观用新的透明度。
    if (key === "skipSeconds" || key === "toolbarAutoHide" || key === "globalSync") {
      await this.plugin.refreshAllToolbars();
    }

    // 声明式路径（1.13+）：两个父开关会改变子项的 disabled 谓词。
    // enableMinDuration → 最短时长秒数；enableSequentialPlay → 切换提示音。
    // 不刷新的话，关掉父开关后子项仍然可编辑。
    if (key === "enableMinDuration" || key === "enableSequentialPlay") {
      this.refreshDeclarativeStates();
    }
  }

  /**
   * 数值控件的校验：越界时给出提示，而不是默默改掉用户输入。
   *
   * 返回空字符串表示接受；返回非空字符串会被 Obsidian 显示在控件下方。
   */
  private validateSpeed(value: number, min: number, max: number): string | void {
    if (!Number.isFinite(value)) return t("errNotANumber");
    if (value < min || value > max) return t("errOutOfRange", { min, max });
    return undefined;
  }

  /**
   * 「按钮外观」分组（背景透明度 / 悬停透明度）。
   *
   * 用 render 而不是 control：这两个滑块需要**实时**更新 CSS 变量
   * （--mse-btn-opacity / --mse-btn-hover-opacity），
   * 而声明式的 slider 控件没有「拖动中」回调。
   *
   * 注意：这里的 Setting 由框架创建（render 回调收到的是现成的 Setting），
   * 所以要把滑块**挂到它上面**，不能再 new 一个 Setting 塞进去 ——
   * 那会造成 Setting 嵌套 Setting 的异常布局。
   */
  private renderAppearanceGroup(setting: Setting): void {
    setting.settingEl.addClass("mse-appearance-group");
    // 自定义块占满整行：清掉默认的名称与描述，
    // 标题由 `group.heading` 提供，说明文字由下面两个子 Setting 各自提供。
    // 命令式路径是「heading 行 + 两个 slider 行」，这里保持一致。
    setting.infoEl.empty();
    // 声明式路径下 display() 不会被调用，CSS 变量必须在这里初始化，
    // 否则 1.13+ 的用户拿不到自己设的透明度。
    this.applyOpacityVariables();

    // 子标题「按钮外观」：命令式路径有（renderButtonsSection 里那一行
    // setHeading），声明式路径此前**没有** —— 1.13+ 的用户看不到这一行，
    // 两个透明度滑块直接顶在「按钮列表」下面，层级比 1.12 的用户少一层。
    // 声明式 API 没有「组内子标题」这个概念，所以在块里自己画一行。
    new Setting(setting.controlEl)
      .setName(t("headingButtonAppearance"))
      .setHeading()
      .setClass("mse-settings-subheading");

    const bgSetting = new Setting(setting.controlEl)
      .setName(t("labelBgOpacity"))
      .setDesc(t("descBgOpacity"));
    this.attachOpacitySlider(
      bgSetting,
      this.plugin.settings.buttonOpacity,
      "buttonOpacity",
      (v) => {
        this.plugin.settings.buttonOpacity = v;
        this.applyOpacityVariables();
      }
    );

    const hoverSetting = new Setting(setting.controlEl)
      .setName(t("labelHoverOpacity"))
      .setDesc(t("descHoverOpacity"));
    this.attachOpacitySlider(
      hoverSetting,
      this.plugin.settings.buttonHoverOpacity,
      "buttonHoverOpacity",
      (v) => {
        this.plugin.settings.buttonHoverOpacity = v;
        this.applyOpacityVariables();
      }
    );
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    // 不要在这里放 `setName("Media Speed Enhancer").setHeading()` ——
    // Obsidian 商店审查明确要求「设置标题里不要重复插件名」：
    // 设置页顶部已经显示插件名，再写一遍既冗余，也会让审查不通过（1.0.42 被下架）。
    // 各分组的标题由 renderXxxSection 自己的 heading 提供。

    this.renderButtonsSection(containerEl);
    this.renderSpeedSection(containerEl);
    this.renderSkipSection(containerEl);
    this.renderToolbarSection(containerEl);
    this.renderCompatSection(containerEl);

    this.applyOpacityVariables();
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

  // ===========================================================================
  // 1) 按钮
  // ===========================================================================
  private renderButtonsSection(root: HTMLElement): void {
    new Setting(root)
      .setName(t("headingButtons"))
      .setHeading()
      .setClass("mse-settings-heading");

    // 容器化列表：刷新列表（拖拽排序 / 还原默认）只清空容器，不影响 slider。
    this.buttonListContainer = root.createDiv({ cls: "mse-button-list-wrap" });
    this.renderButtonList(this.buttonListContainer);

    new Setting(root)
      .setName(t("headingButtonAppearance"))
      .setHeading()
      .setClass("mse-settings-subheading");

    this.renderOpacitySlider(
      root,
      t("labelBgOpacity"),
      t("descBgOpacity"),
      this.plugin.settings.buttonOpacity,
      "buttonOpacity",
      (v) => {
        this.plugin.settings.buttonOpacity = v;
        this.applyOpacityVariables();
      }
    );

    this.renderOpacitySlider(
      root,
      t("labelHoverOpacity"),
      t("descHoverOpacity"),
      this.plugin.settings.buttonHoverOpacity,
      "buttonHoverOpacity",
      (v) => {
        this.plugin.settings.buttonHoverOpacity = v;
        this.applyOpacityVariables();
      }
    );
  }

  /**
   * 声明式路径里的「按钮列表」自定义块。
   *
   * 与命令式路径共用 {@link renderButtonList} —— 两条路径不各自实现一遍，
   * 否则迟早漂移。这正是本缺陷的成因：命令式有、声明式没有，
   * 结果 1.13+ 的用户完全无法启用/禁用按钮、也无法调整顺序。
   *
   * 内容画进 `setting.controlEl`，不是 `setting.settingEl`：
   * Obsidian 的 Setting 结构是 `settingEl > (infoEl, controlEl)`，
   * `settingEl.empty()` 会把 controlEl 一起清掉（脱离 DOM）。
   */
  private renderButtonListBlock(setting: Setting): void {
    setting.setClass("mse-button-list-block");
    // 自定义块要占满整行，所以清掉默认的名称与描述 ——
    // 分组标题由 `group.heading` 提供（Obsidian 自己渲染成 <h3>），
    // 说明文字画进正文区。命令式路径做的是同一件事
    // （按钮列表那一节只画列表本身，标题是独立的 heading 行），
    // 两条路径的可见内容因此一致。
    //
    // 少了这一步，1.13+ 的用户会同时看到「按钮列表」这个行名
    // 和「拖拽排序…」这段说明，而 1.12 的用户只看得到后者。
    setting.infoEl.empty();
    const container = setting.controlEl.createDiv({ cls: "mse-button-list-wrap" });
    // 让「重置」按钮能只刷新列表（声明式路径下 display() 不会被调用，
    // this.buttonListContainer 必须在渲染时登记）。
    this.buttonListContainer = container;
    this.renderButtonList(container);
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
    const rowToggles: Map<ButtonId, HTMLInputElement> = new Map();
    const order = this.plugin.settings.buttonOrder;

    for (let rowIndex = 0; rowIndex < order.length; rowIndex++) {
      const id = order[rowIndex];
      const meta = BUTTON_META.find((b) => b.id === id);
      if (!meta) continue;

      const row = list.createDiv({
        cls: "mse-button-order-row",
        attr: { "data-button-id": id, draggable: "true" },
      });
      const handle = row.createSpan({
        cls: "mse-button-order-handle",
        text: "≡",
      });
      handle.setAttr("aria-hidden", "true");

      const copy = row.createDiv({ cls: "mse-button-order-copy" });
      copy.createSpan({ text: meta.name, cls: "mse-button-order-label" });
      copy.createSpan({ text: meta.description, cls: "mse-button-order-desc" });

      const moveWrap = row.createDiv({ cls: "mse-button-order-move" });
      const upBtn = moveWrap.createEl("button", {
        cls: "mse-order-btn mse-order-up",
        text: "↑",
        attr: {
          type: "button",
          "aria-label": t("moveUpAria", { name: meta.name }),
        },
      });
      upBtn.disabled = rowIndex === 0;
      upBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.moveButtonBy(id, -1, list, orderRows, orderMoves);
      });
      const downBtn = moveWrap.createEl("button", {
        cls: "mse-order-btn mse-order-down",
        text: "↓",
        attr: {
          type: "button",
          "aria-label": t("moveDownAria", { name: meta.name }),
        },
      });
      downBtn.disabled = rowIndex === order.length - 1;
      downBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.moveButtonBy(id, 1, list, orderRows, orderMoves);
      });
      orderMoves.set(id, { up: upBtn, down: downBtn });

      const toggle = row.createEl("input", {
        type: "checkbox",
        cls: "mse-button-order-toggle",
        attr: { "aria-label": t("enableBtnAria", { name: meta.name }) },
      });
      toggle.checked = this.plugin.settings.enabledButtons[id];
      this.applyButtonRowState(row, toggle.checked);

      toggle.addEventListener("click", (e) => e.stopPropagation());
      toggle.addEventListener("change", () => {
        void this.onButtonToggleChanged(id, toggle, row);
      });

      row.addEventListener("dragstart", (e) => {
        dragSrcId = id;
        row.classList.add("mse-dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", id);
        }
      });
      row.addEventListener("dragend", () => {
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
      rowToggles.set(id, toggle);
    }

    // 列表底部：简短提示 + 标准化的"重置"按钮（用 Setting.addButton 渲染，
    // 与 Obsidian 核心插件的 "查看 / 删除" 按钮保持一致风格）。
    const footer = new Setting(container)
      .setName(t("dragHint"))
      .addButton((btn) =>
        btn
          .setButtonText(t("reset"))
          .onClick(async () => {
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
            this.refreshDependentSettingStates();
            // 声明式路径（1.13+）：按钮开关会改变若干 control 的 disabled 谓词，
            // 必须让框架重新求值。不调用的话，「按住倍速」关掉后
            // 「临时倍速」这一项仍然是可编辑的。
            this.refreshDeclarativeStates();
          })
      );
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
    // 联动：相关设置项的可用状态
    this.refreshDependentSettingStates();
    // 声明式路径（1.13+）：重新求值各 control 的 disabled 谓词。
    this.refreshDeclarativeStates();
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

  /**
   * 同步"按钮依赖项"（临时倍速、后退/前进秒数、最短时长秒数）的
   * enabled / disabled 视觉状态。供按钮开关变化时调用。
   */
  private refreshDependentSettingStates(): void {
    const holdEnabled = !!this.plugin.settings.enabledButtons.holdSpeed;
    this.tempSpeedSetting?.setDisabled(!holdEnabled);

    const skipAnyEnabled =
      !!this.plugin.settings.enabledButtons.skipBack ||
      !!this.plugin.settings.enabledButtons.skipForward;
    this.skipSecondsSetting?.setDisabled(!skipAnyEnabled);

    // 最短时长秒数 = enableMinDuration 子项；也按 disabled 处理。
    const minEnabled = !!this.plugin.settings.enableMinDuration;
    this.minDurationSetting?.setDisabled(!minEnabled);

    // v1.0.38: 切换音频提示音 = enableSequentialPlay 子项。
    const seqEnabled = !!this.plugin.settings.enableSequentialPlay;
    this.seqToneSetting?.setDisabled(!seqEnabled);
  }

  /**
   * 声明式路径（Obsidian 1.13+）的状态刷新。
   *
   * 1.13+ 的设置树由框架持有，改了状态要让它自己重新求值：
   * `refreshDomState()` 重新求值各 control 的 `disabled` 谓词
   * （官方 d.ts：「Call this from a render callback's onChange ... after
   * mutating state that other settings' predicates depend on」）。
   *
   * 按钮开关只影响 disabled 谓词，不影响结构，所以用 refreshDomState 就够；
   * 按钮顺序变了会改变列表的渲染内容，交给 refreshAllToolbars 重建工具栏，
   * 列表本身由 renderButtonList 重画。
   *
   * `requireApiVersion` 是 Obsidian 官方的运行时特性探测 ——
   * 低于 1.13.0 的版本没有这个方法，调用会抛错。
   */
  private refreshDeclarativeStates(): void {
    if (requireApiVersion("1.13.0")) {
      this.refreshDomState();
    }
  }

  // ===========================================================================
  // 2) 倍速
  // ===========================================================================
  private renderSpeedSection(root: HTMLElement): void {
    new Setting(root)
      .setName(t("headingSpeed"))
      .setHeading()
      .setClass("mse-settings-heading");

    const speedSetting = new Setting(root)
      .setName(t("labelTempSpeed"))
      .setDesc(t("descTempSpeed"));

    speedSetting.addText((text) => {
      text.setValue(String(this.plugin.settings.tempSpeed))
        .onChange(async (value) => {
          // 归一化走 src/speed.ts 的纯函数（被单测覆盖），
          // 不在这里另写一份内联校验 —— 两套逻辑必然漂移。
          const num = normalizeTempSpeed(value, DEFAULT_SETTINGS.tempSpeed);
          if (num !== this.plugin.settings.tempSpeed) {
            this.plugin.settings.tempSpeed = num;
            await this.plugin.saveSettings();
          }
        });
      text.inputEl.type = "number";
      text.inputEl.min = String(SPEED_MIN);
      text.inputEl.max = String(SPEED_MAX);
      text.inputEl.step = "0.25";
    });

    speedSetting.addExtraButton((btn) =>
      btn
        .setIcon("rotate-ccw")
        .setTooltip(t("resetTooltip"))
        .onClick(async () => {
          this.plugin.settings.tempSpeed = DEFAULT_SETTINGS.tempSpeed;
          await this.plugin.saveSettings();
          // 直接更新输入框值，避免 this.display() 触发滚动复位
          const input = speedSetting.controlEl.querySelector<HTMLInputElement>(
            "input[type='number']"
          );
          if (input) input.value = String(DEFAULT_SETTINGS.tempSpeed);
        })
    );

    this.tempSpeedSetting = speedSetting;
    this.refreshDependentSettingStates();

    this.customSpeedsDraft = formatCustomSpeeds(
      this.plugin.settings.customSpeeds
    );
    const speedsSetting = new Setting(root)
      .setName(t("labelCustomSpeeds"))
      .setDesc(
        t("descCustomSpeeds", { min: SPEED_MIN, max: SPEED_MAX })
      );

    speedsSetting.addTextArea((text) => {
      text.setValue(this.customSpeedsDraft);
      text.onChange((value) => {
        this.customSpeedsDraft = value;
      });
      text.inputEl.addEventListener("blur", () => {
        const parsed = parseCustomSpeeds(this.customSpeedsDraft);
        this.plugin.settings.customSpeeds = parsed;
        void this.plugin.saveSettings();
        const normalized = formatCustomSpeeds(parsed);
        this.customSpeedsDraft = normalized;
        if (text.inputEl.value !== normalized) {
          text.setValue(normalized);
        }
      });
      text.inputEl.rows = 10;
      text.inputEl.cols = 28;
      text.inputEl.addClass("mse-textarea");
    });

    speedsSetting.addExtraButton((btn) =>
      btn
        .setIcon("rotate-ccw")
        .setTooltip(t("resetTooltip"))
        .onClick(async () => {
          this.plugin.settings.customSpeeds = [...DEFAULT_CUSTOM_SPEEDS];
          await this.plugin.saveSettings();
          const ta = speedsSetting.controlEl.querySelector<HTMLTextAreaElement>(
            "textarea"
          );
          if (ta) ta.value = formatCustomSpeeds(DEFAULT_CUSTOM_SPEEDS);
          this.customSpeedsDraft = formatCustomSpeeds(DEFAULT_CUSTOM_SPEEDS);
        })
    );

    new Setting(root)
      .setName(t("labelGlobalSync"))
      .setDesc(t("descGlobalSync"))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.globalSync)
          .onChange(async (value) => {
            this.plugin.settings.globalSync = value;
            await this.plugin.saveSettings();
            await this.plugin.refreshAllToolbars();
          })
      );
  }

  // ===========================================================================
  // 3) 跳转
  // ===========================================================================
  private renderSkipSection(root: HTMLElement): void {
    new Setting(root)
      .setName(t("headingSkip"))
      .setHeading()
      .setClass("mse-settings-heading");

    const skipSetting = new Setting(root)
      .setName(t("labelSkipSeconds"))
      .setDesc(t("descSkipSeconds"));

    skipSetting.addText((text) => {
      text.setValue(String(this.plugin.settings.skipSeconds))
        .onChange(async (value) => {
          // 同上：归一化走被单测覆盖的纯函数。
          const num = normalizeSkipSeconds(value, DEFAULT_SETTINGS.skipSeconds);
          if (num !== this.plugin.settings.skipSeconds) {
            this.plugin.settings.skipSeconds = num;
            await this.plugin.saveSettings();
            // v1.0.35: 立即重建所有工具栏，按钮 label 会用新 skipSeconds
            await this.plugin.refreshAllToolbars();
          }
        });
      text.inputEl.type = "number";
      text.inputEl.min = String(SKIP_MIN);
      text.inputEl.max = String(SKIP_MAX);
      text.inputEl.step = "1";
    });

    skipSetting.addExtraButton((btn) =>
      btn
        .setIcon("rotate-ccw")
        .setTooltip(t("resetTooltip"))
        .onClick(async () => {
          this.plugin.settings.skipSeconds = DEFAULT_SETTINGS.skipSeconds;
          await this.plugin.saveSettings();
          await this.plugin.refreshAllToolbars();
          const input = skipSetting.controlEl.querySelector<HTMLInputElement>(
            "input[type='number']"
          );
          if (input) input.value = String(DEFAULT_SETTINGS.skipSeconds);
        })
    );

    this.skipSecondsSetting = skipSetting;
    this.refreshDependentSettingStates();
  }

  // ===========================================================================
  // 4) 工具栏
  // ===========================================================================
  private minDurationSetting: Setting | null = null;
  /** v1.0.38: 顺序播放的"切换音频提示音"开关，未启用顺序播放时禁用 */
  private seqToneSetting: Setting | null = null;

  private renderToolbarSection(root: HTMLElement): void {
    new Setting(root)
      .setName(t("headingToolbar"))
      .setHeading()
      .setClass("mse-settings-heading");

    new Setting(root)
      .setName(t("labelAutoHide"))
      .setDesc(
        t("descAutoHide")
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.toolbarAutoHide)
          .onChange(async (value) => {
            this.plugin.settings.toolbarAutoHide = value;
            await this.plugin.saveSettings();
            await this.plugin.refreshAllToolbars();
          })
      );

    const minDurationToggleSetting = new Setting(root)
      .setName(t("labelMinDuration"))
      .setDesc(t("descMinDuration"));

    minDurationToggleSetting.addToggle((toggle) =>
      toggle
        .setValue(this.plugin.settings.enableMinDuration)
        .onChange(async (value) => {
          this.plugin.settings.enableMinDuration = value;
          await this.plugin.saveSettings();
          await this.plugin.refreshAllToolbars();
          this.refreshDependentSettingStates();
        })
    );

    const minDurationSetting = new Setting(root)
      .setName(t("labelMinDurationSeconds"))
      .setDesc(t("descMinDurationSeconds"));

    minDurationSetting.addText((text) => {
      text.setValue(String(this.plugin.settings.minDurationSeconds))
        .onChange(async (value) => {
          // 同上：归一化走被单测覆盖的纯函数。
          const num = normalizeMinDurationSeconds(
            value,
            DEFAULT_SETTINGS.minDurationSeconds
          );
          if (num !== this.plugin.settings.minDurationSeconds) {
            this.plugin.settings.minDurationSeconds = num;
            await this.plugin.saveSettings();
          }
        });
      text.inputEl.type = "number";
      text.inputEl.min = String(MIN_DURATION_MIN);
      text.inputEl.max = String(MIN_DURATION_MAX);
      text.inputEl.step = "1";
    });

    minDurationSetting.addExtraButton((btn) =>
      btn
        .setIcon("rotate-ccw")
        .setTooltip(t("resetTooltip"))
        .onClick(async () => {
          this.plugin.settings.minDurationSeconds = DEFAULT_SETTINGS.minDurationSeconds;
          await this.plugin.saveSettings();
          const input =
            minDurationSetting.controlEl.querySelector<HTMLInputElement>(
              "input[type='number']"
            );
          if (input) input.value = String(DEFAULT_SETTINGS.minDurationSeconds);
        })
    );

    this.minDurationSetting = minDurationSetting;

    // v1.0.38: 顺序播放（同一 Markdown 笔记里的音频自动连播）
    new Setting(root)
      .setName(t("labelAutoPlayNext"))
      .setDesc(t("descAutoPlayNext"))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableSequentialPlay)
          .onChange(async (value) => {
            this.plugin.settings.enableSequentialPlay = value;
            await this.plugin.saveSettings();
            this.refreshDependentSettingStates();
          })
      );

    const seqToneSetting = new Setting(root)
      .setName(t("labelSwitchChime"))
      .setDesc(t("descSwitchChime"));

    seqToneSetting.addToggle((toggle) =>
      toggle
        .setValue(this.plugin.settings.sequentialPlayTone)
        .onChange(async (value) => {
          this.plugin.settings.sequentialPlayTone = value;
          await this.plugin.saveSettings();
        })
    );

    seqToneSetting.addExtraButton((btn) =>
      btn
        .setIcon("rotate-ccw")
        .setTooltip(t("resetTooltip"))
        .onClick(async () => {
          this.plugin.settings.sequentialPlayTone =
            DEFAULT_SETTINGS.sequentialPlayTone;
          await this.plugin.saveSettings();
          const input =
            seqToneSetting.controlEl.querySelector<HTMLInputElement>(
              "input[type='checkbox']"
            );
          if (input) input.checked = DEFAULT_SETTINGS.sequentialPlayTone;
        })
    );

    this.seqToneSetting = seqToneSetting;

    this.refreshDependentSettingStates();
  }

  // ===========================================================================
  // 5) 兼容性
  // ===========================================================================
  private renderCompatSection(root: HTMLElement): void {
    new Setting(root)
      .setName(t("headingCompat"))
      .setHeading()
      .setClass("mse-settings-heading");

    new Setting(root)
      .setName(t("labelTouch"))
      .setDesc(t("descTouch"))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableTouchOptimization)
          .onChange(async (value) => {
            this.plugin.settings.enableTouchOptimization = value;
            await this.plugin.saveSettings();
            await this.plugin.refreshAllToolbars();
          })
      );
  }

  // ===========================================================================
  // 工具：滑块
  // ===========================================================================

  /**
   * 往一个已存在的 Setting 上挂透明度滑块 + 还原按钮。
   *
   * 抽出来的原因：命令式路径（Obsidian 1.5–1.12）需要**新建**一个 Setting，
   * 声明式路径（1.13+）拿到的是框架已经建好的 Setting ——
   * 在它的 controlEl 里再 new 一个 Setting 会造成嵌套布局。
   * 两条路径共用同一份「滑块 + 还原」逻辑，行为才不会漂移。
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

  /** 命令式路径：新建 Setting 并挂上透明度滑块 */
  private renderOpacitySlider(
    root: HTMLElement,
    name: string,
    desc: string,
    initial: number,
    settingKey: "buttonOpacity" | "buttonHoverOpacity",
    onChange: (value: number) => void
  ): void {
    const setting = new Setting(root)
      .setName(name)
      .setDesc(desc);
    this.attachOpacitySlider(setting, initial, settingKey, onChange);
  }
}
