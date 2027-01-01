import { Notice, Plugin, setIcon } from "obsidian";
import type { ButtonId, MediaSpeedEnhancerSettings } from "./settings";
import { t } from "./i18n"; // P2-1: 类型单独 import，避免运行时循环依赖
import {
  DEFAULT_SETTINGS,
  MediaSpeedEnhancerSettingTab,
} from "./settings";
import {
  formatRate,
  isCurrentRate,
  normalizeButtonOrder,
  normalizeSpeedSettings,
} from "./src/speed";
import { applyOpacityVariables } from "./src/appearance";
import {
  MENU_COLUMNS,
  computeMenuPlacement,
  moveMenuIndex,
  type MenuNavigationKey,
} from "./src/menu";
import { shouldUseNarrowLayout } from "./src/layout";

// ============================================================================
// 关键设计决策 / Critical Design Decisions
// ============================================================================
//
// 1. Flex 侧栏方案（v1.0.2 重构）
//    原生 HTML5 `<audio controls>` / `<video controls>` 的控制条由浏览器渲染在
//    Shadow DOM 中，无法从外部 JS 访问内部按钮 DOM（Web 规范决定）。
//    v1.0.2 改为：容器 flex 布局，按钮作为 flex 子项放在 audio/video 左侧外，
//    audio/video 宽度让出 168px，按钮不再悬浮遮挡原生控制条。
//
// 2. Anchor 单独容器（P1-8 修复后，v1.0.2 沿用）
//    Anchor 按钮（当前倍速徽标）始终可见（opacity:1），格式如 "1.0×"。
//
// 3. 注入生命周期
//    - MutationObserver 监听 document.body / workspace 根容器（递归扫描内部 media）
//    - 启动后 30 秒内每 2 秒轮询兜底（修复新插入音频被漏掉的情况）
//    - WeakMap<HTMLMediaElement, ToolbarCleanup>：支持重渲染后的重新挂载（P1-10）
//    - Set<ToolbarCleanup>：用于 onunload 时遍历清理
//
// ============================================================================

// ----------------------------------------------------------------------------
// 常量
// ----------------------------------------------------------------------------

/** v1.0.2: 轮询兜底时长（毫秒） */
const POLLING_DURATION_MS = 30_000;
/** v1.0.2: 轮询间隔（毫秒） */
const POLLING_INTERVAL_MS = 2_000;

const CLS = {
  container: "mse-container",
  containerNarrow: "mse-container-narrow",
  toolbar: "mse-toolbar",
  toolbarAutoHide: "mse-toolbar-auto-hide",
  anchorWrap: "mse-anchor-wrap", // v1.0.8+: anchor 容器 div（无样式）
  controlsWrap: "mse-controls-wrap", // v1.0.3+: anchor + toolbar 整体容器
  controlsExpanded: "mse-expanded",
  clusterLeft: "mse-cluster mse-cluster-left",
  btn: "mse-btn",
  anchor: "mse-anchor",
  anchorSpeed: "mse-anchor-speed", // v1.0.9: speed 文本 span
  anchorIcon: "mse-anchor-icon", // v1.0.9: 下拉图标 span
  skipBack: "mse-skip-back",
  skipForward: "mse-skip-forward",
  holdSpeed: "mse-hold-speed",
  playPause: "mse-play-pause", // v1.0.13: 播放/暂停按钮
  // v1.0.9: 删除了 adjustSpeed（功能合并到 anchor）
  active: "is-active",
  menu: "mse-menu",
  menuItem: "mse-menu-item",
  menuItemActive: "is-active",
  menuSpeed: "mse-menu-speed",
  // v1.0.40: 祖先容器工具类（styles.css 定义，替代 inline style）
  ancestorOverflowVisible: "mse-ancestor-overflow-visible",
  ancestorRelative: "mse-ancestor-position-relative",
} as const;

// ----------------------------------------------------------------------------
// 类型
// ----------------------------------------------------------------------------

/**
 * 磁盘上读到的原始设置。
 *
 * data.json 是用户可以手改的，插件升级也会带来自上个版本的字段 ——
 * 因此字段可能缺失、类型不对、越界。所有字段都按「不可信输入」处理。
 */
type StoredSettings = Partial<MediaSpeedEnhancerSettings> & {
  /** v1.0.27 旧版字段：与 toolbarAutoHide 语义相反 */
  alwaysExpand?: boolean;
};

interface ToolbarCleanup {
  toolbar: HTMLElement;
  controlsWrap: HTMLElement;
  cleanups: Array<() => void>;
}

interface OpenMenu {
  menu: HTMLElement;
  button: HTMLElement;
  /** P1-1: setTimeout id，用于在 closeMenu/onunload 中 clearTimeout */
  cleanupTimer: number;
  /** P1-9: 关闭后焦点恢复目标 */
  previouslyFocused: HTMLElement;
  cleanups: Array<() => void>;
}

interface ButtonResult {
  btn: HTMLButtonElement;
  cleanups: Array<() => void>;
}

/**
 * v1.1.0: 跳过静音检测器
 * 用 MediaElementAudioSourceNode + AnalyserNode 抓取实时能量，
 * 在一个滑动窗口里计算 RMS，遇到连续 silenceMinMs 静音则跳到片段末尾。
 */
// ----------------------------------------------------------------------------
  // 辅助：ListenerBag — 收集 addEventListener/removeEventListener 配对
  // ----------------------------------------------------------------------------

class ListenerBag {
  private readonly items: Array<{
    target: EventTarget;
    type: string;
    handler: EventListener;
    capture?: boolean;
  }> = [];

  /** 添加监听并自动配对移除函数 */
  add<E extends Event = Event>(
    target: EventTarget,
    type: string,
    handler: (event: E) => void,
    capture?: boolean
  ): void {
    const listener = handler as EventListener;
    target.addEventListener(type, listener, capture);
    this.items.push({ target, type, handler: listener, capture });
  }

  /** 移除所有已添加的监听 */
  clear(): void {
    for (const item of this.items) {
      try {
        item.target.removeEventListener(
          item.type,
          item.handler,
          item.capture
        );
      } catch {
        /* ignore */
      }
    }
    this.items.length = 0;
  }
}

// ----------------------------------------------------------------------------
// 插件主类
// ----------------------------------------------------------------------------

export default class MediaSpeedEnhancerPlugin extends Plugin {
  settings!: MediaSpeedEnhancerSettings;

  private observer: MutationObserver | null = null;
  /** P1-10: 用 WeakMap 替代 WeakSet，支持重渲染后的重挂载检测 */
  private injectedMap: WeakMap<HTMLMediaElement, ToolbarCleanup> = new WeakMap();
  /** 用于 onunload 遍历清理（WeakMap 不可迭代） */
  private allCleanups: Set<ToolbarCleanup> = new Set();
  private openMenu: OpenMenu | null = null;
  /** 已跟踪的文档（主窗口 + 每个 popout 窗口），用于扫描与全局监听。 */
  private readonly trackedDocuments: Set<Document> = new Set();
  /** v1.0.2: 轮询兜底 timer（启动后 30s 内每 2s 全量扫描一次，捕获 MutationObserver 漏掉的动态插入） */
  private pollingTimer: number | null = null;
  /** v1.0.36: 最近一次交互/播放的媒体，快捷键命令的作用目标 */
  private lastActiveMedia: HTMLMediaElement | null = null;
  /** v1.0.36: 快捷键"切换临时倍速"时记录的原始 playbackRate */
  private readonly holdSpeedOrigins: WeakMap<HTMLMediaElement, number> =
    new WeakMap();
  /** 当前命令名里写着的跳转秒数；改变后需要重新注册命令以更新名称。 */
  private registeredSkipSeconds: number | null = null;

  // ------------------------------------------------------------------
  // 生命周期
  // ------------------------------------------------------------------

  async onload(): Promise<void> {
    await this.loadSettings();

    this.addSettingTab(new MediaSpeedEnhancerSettingTab(this.app, this));

    // v1.0.36: 注册命令，让 4 个按钮均可绑定快捷键（作用目标 = 当前/最近使用的媒体）
    this.registerCommands();

    // P1-4: observer 回调中对每个节点 try/catch，单点异常不影响后续节点
    // v1.0.2: 重写为 handleMutations，新增对节点内嵌套 media 的递归扫描
    this.observer = new MutationObserver((mutations) => {
      this.handleMutations(mutations);
    });

    const mainDoc =
      this.app?.workspace?.containerEl?.ownerDocument ?? activeDocument;
    this.trackDocument(mainDoc);

    // 已经打开的 popout 窗口也要纳入跟踪
    try {
      this.app.workspace.iterateAllLeaves((leaf) => {
        const doc = leaf.view?.containerEl?.ownerDocument;
        if (doc) this.trackDocument(doc);
      });
    } catch {
      /* 极少数环境没有 iterateAllLeaves，退化为只跟踪主窗口 */
    }

    // 后续打开的 popout 窗口：跟踪它的 document 并立即扫描
    this.registerEvent(
      this.app.workspace.on("window-open", (_workspaceWindow, win) => {
        this.trackDocument(win.document);
        this.applyAppearance();
        this.scanAndInject(win.document.body);
      })
    );

    // 按钮外观（透明度）是**渲染层**的状态，写在插件加载时，
    // 而不是等用户打开设置页才写。必须先完成文档跟踪，
    // 才能把 CSS 变量写到主窗口与已打开的 popout 窗口。
    this.applyAppearance();

    const wsContainer = this.app?.workspace?.containerEl;
    if (wsContainer && wsContainer !== mainDoc.body) {
      try {
        this.observer.observe(wsContainer, {
          childList: true,
          subtree: true,
        });
      } catch {
        /* ignore */
      }
    }

    for (const doc of this.trackedDocuments) {
      this.scanAndInject(doc.body);
    }

    // v1.0.2: 启动轮询兜底，捕获 MutationObserver 漏掉的动态媒体插入
    this.startPollingFallback();
  }

  /** 把某个文档纳入跟踪：监听 body 的 DOM 变化。 */
  private trackDocument(doc: Document): void {
    if (this.trackedDocuments.has(doc)) return;
    this.trackedDocuments.add(doc);
    if (!this.observer || !doc.body) return;
    try {
      this.observer.observe(doc.body, { childList: true, subtree: true });
    } catch {
      /* 文档已销毁等情况：忽略 */
    }
  }

  onunload(): void {
    // 1. 断开 observer
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }

    // 1.5 v1.0.2: 清理轮询兜底 timer
    if (this.pollingTimer !== null) {
      window.clearTimeout(this.pollingTimer);
      this.pollingTimer = null;
    }

    // 2. 关闭菜单（含 clearTimeout + 焦点恢复 + ARIA 复位）
    this.closeMenu();

    // 3. 遍历清理所有工具栏 + anchor 包装
    for (const cleanup of this.allCleanups) {
      for (const fn of cleanup.cleanups) {
        try {
          fn();
        } catch (e) {
          console.warn("[media-speed-enhancer] toolbar cleanup error:", e);
        }
      }
      // v1.0.3: controlsWrap 包含 anchorWrap + toolbar，移除它即清理两者
      try {
        cleanup.controlsWrap.remove();
      } catch {
        /* ignore */
      }
    }
    this.allCleanups.clear();

    // v1.0.40: 清理祖先容器上的溢出/定位工具类（styles.css 定义，替代 inline style）
    for (const doc of this.trackedDocuments) {
      for (const el of Array.from(
        doc.querySelectorAll(
          `.${CLS.ancestorOverflowVisible}, .${CLS.ancestorRelative}`
        )
      )) {
        el.removeClasses([CLS.ancestorOverflowVisible, CLS.ancestorRelative]);
      }
    }
    this.trackedDocuments.clear();
  }

  /**
   * 读盘 + 归一化设置。
   *
   * 这是**唯一**的设置加载路径：`onload` 与（将来的）重新加载都走这里。
   * 此前 `onload` 内联了一份加载逻辑、`loadSettings` 又写了一份，两份在
   * 「是否归一化 customSpeeds」上不一致 —— `loadSettings` 漏了归一化，
   * 一旦有人调用它，磁盘上的非法倍速就会直接进内存。
   *
   * 归一化本身交给 src/speed.ts 的 normalizeSpeedSettings（纯函数，可单测）：
   * 磁盘上的 data.json 用户可以手改，字段可能缺失、类型不对、越界。
   * **未经归一化的值会真的炸** —— 实测 Chromium：
   *   el.playbackRate = -1  → NotSupportedError
   *   el.playbackRate = NaN → TypeError
   * 而 tempSpeed 会被直接赋给 mediaEl.playbackRate（按住倍速 / 快捷键）。
   */
  async loadSettings(): Promise<void> {
    // loadData() 在「插件首次启用」时返回 null（Obsidian 不会为一个没存过数据的
    // 插件创建 data.json）。旧代码把它直接当对象用 → stored.enabledButtons 抛
    // TypeError → onload 失败 → 插件根本起不来。
    //
    // 用类型标注而不是 `as` 断言：断言在「raw 已经 narrow 过」时是多余的，
    // Obsidian 商店审查会把它列为 Warning（不改变表达式类型的断言）。
    const raw = (await this.loadData()) as StoredSettings | null | undefined;
    const stored: StoredSettings = raw ?? {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, stored, {
      enabledButtons: Object.assign(
        {},
        DEFAULT_SETTINGS.enabledButtons,
        stored.enabledButtons ?? {}
      ),
      buttonOrder: this.normalizeButtonOrder(stored.buttonOrder),
    });
    // 兼容旧版本：若旧数据只有“始终展开所有按钮”，转换为统一的自动隐藏开关。
    if (!("toolbarAutoHide" in stored) && typeof stored.alwaysExpand === "boolean") {
      this.settings.toolbarAutoHide = !stored.alwaysExpand;
    }

    // 倍速相关的数值字段全部按「不可信输入」归一化。
    // 此前只归一化了 customSpeeds，tempSpeed / skipSeconds / minDurationSeconds
    // 是「读到就信」—— 脏数据会一路流到 playbackRate 赋值与时长比较。
    const normalized = normalizeSpeedSettings(stored, {
      tempSpeed: DEFAULT_SETTINGS.tempSpeed,
      customSpeeds: DEFAULT_SETTINGS.customSpeeds,
      skipSeconds: DEFAULT_SETTINGS.skipSeconds,
      minDurationSeconds: DEFAULT_SETTINGS.minDurationSeconds,
      buttonOpacity: DEFAULT_SETTINGS.buttonOpacity,
      buttonHoverOpacity: DEFAULT_SETTINGS.buttonHoverOpacity,
    });
    this.settings.tempSpeed = normalized.tempSpeed;
    this.settings.customSpeeds = normalized.customSpeeds;
    this.settings.skipSeconds = normalized.skipSeconds;
    this.settings.minDurationSeconds = normalized.minDurationSeconds;
    this.settings.buttonOpacity = normalized.buttonOpacity;
    this.settings.buttonHoverOpacity = normalized.buttonHoverOpacity;
  }

  private normalizeButtonOrder(order: unknown): ButtonId[] {
    return normalizeButtonOrder<ButtonId>(
      order,
      ["skipBack", "skipForward", "holdSpeed", "playPause"],
      DEFAULT_SETTINGS.buttonOrder
    );
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  /**
   * 把按钮外观（透明度）写进 CSS 变量。
   *
   * 设置页在改外观时也会调它 —— 单一出口，
   * 避免「插件加载时写一次、设置页又写一次、两边算法不一样」。
   */
  applyAppearance(): void {
    const docs = new Set<Document>(this.trackedDocuments);
    docs.add(activeDocument);
    for (const doc of docs) {
      applyOpacityVariables(
        doc.documentElement.style,
        this.settings.buttonOpacity,
        this.settings.buttonHoverOpacity
      );
    }
  }

  // ------------------------------------------------------------------
  // v1.0.36: 快捷键命令
  // ------------------------------------------------------------------

  /**
   * 注册 4 个命令，对应 4 个功能按钮。
   * 命令不带默认 hotkey（官方建议避免与其它插件/用户冲突），
   * 用户可在 Obsidian「设置 → 快捷键」中自由绑定。
   *
   * 全部走 checkCallback：当前可见区域没有媒体时，命令不出现在命令面板里，
   * 避免在没有东西可跳的空标签页里列出 4 条点了没反应的命令。
   */
  private registerCommands(): void {
    const seconds = this.settings.skipSeconds;
    const withMedia = (
      action: (el: HTMLMediaElement) => void
    ): ((checking: boolean) => boolean) => {
      return (checking: boolean) => {
        const el = this.getActiveMediaTarget();
        if (!el) return false;
        if (!checking) action(el);
        return true;
      };
    };

    this.addCommand({
      id: "skip-back",
      name: t("cmdSkipBack", { seconds }),
      checkCallback: withMedia((el) =>
        this.skipMedia(el, -this.settings.skipSeconds)
      ),
    });

    this.addCommand({
      id: "skip-forward",
      name: t("cmdSkipFwd", { seconds }),
      checkCallback: withMedia((el) =>
        this.skipMedia(el, this.settings.skipSeconds)
      ),
    });

    this.addCommand({
      id: "toggle-hold-speed",
      name: t("cmdTempSpeed"),
      checkCallback: withMedia((el) => this.toggleHoldSpeed(el)),
    });

    this.addCommand({
      id: "toggle-play-pause",
      name: t("cmdPlayPause"),
      checkCallback: withMedia((el) => this.togglePlayPause(el)),
    });

    this.registeredSkipSeconds = seconds;
  }

  /**
   * 跳转秒数变化后重新注册命令，让命令名里的秒数同步更新。
   * removeCommand 是 Obsidian 1.7.2+ 为动态命令提供的公开 API。
   */
  private refreshCommandsIfNeeded(): void {
    if (this.registeredSkipSeconds === this.settings.skipSeconds) return;
    for (const id of [
      "skip-back",
      "skip-forward",
      "toggle-hold-speed",
      "toggle-play-pause",
    ]) {
      this.removeCommand(id);
    }
    this.registerCommands();
  }

  private isMediaVisible(el: HTMLMediaElement): boolean {
    return el.isConnected && el.getClientRects().length > 0;
  }

  /**
   * 命令当前作用目标：优先最近交互且仍可见的媒体，否则取当前活动标签页里的媒体。
   * 都没有时返回 null（命令面板隐藏命令）。
   */
  private getActiveMediaTarget(): HTMLMediaElement | null {
    const last = this.getLastActiveMedia();
    if (last && this.isMediaVisible(last)) return last;

    const doc =
      this.app?.workspace?.containerEl?.ownerDocument ?? activeDocument;
    const activeLeaves = Array.from(
      doc.querySelectorAll(".workspace-leaf.mod-active")
    );
    for (const leaf of activeLeaves) {
      const media = leaf.querySelector<HTMLMediaElement>("audio, video");
      if (media && this.isMediaVisible(media)) return media;
    }
    return null;
  }

  /** 返回当前/最近使用的媒体（已从 DOM 移除则尝试找回同源替换元素）。 */
  private getLastActiveMedia(): HTMLMediaElement | null {
    let el = this.lastActiveMedia;
    if (!el) return null;
    if (!el.isConnected) {
      // v1.0.37: Obsidian 重渲染笔记/视图时会替换媒体元素（旧元素脱离 DOM），
      // 此时尝试用 src 找回替换后的新元素，避免 4 个快捷键集体失效。
      el = this.findMediaBySrc(el);
      this.lastActiveMedia = el;
      if (!el) return null;
    }
    return el;
  }

  /** 按 src 在当前 DOM 中找回同源媒体（媒体被重渲染替换时使用）。 */
  private findMediaBySrc(oldEl: HTMLMediaElement): HTMLMediaElement | null {
    const src = oldEl.currentSrc || oldEl.src;
    if (!src) return null;
    const all = oldEl.ownerDocument.querySelectorAll<HTMLMediaElement>(
      "audio, video"
    );
    for (const cand of Array.from(all)) {
      if (cand !== oldEl && cand.isConnected && cand.currentSrc === src) {
        return cand;
      }
    }
    return null;
  }

  /** 在媒体发生"被使用"时记录为目标，供快捷键命令定位。 */
  private trackActiveMedia(mediaEl: HTMLMediaElement): void {
    this.lastActiveMedia = mediaEl;
  }

  private skipMedia(el: HTMLMediaElement, delta: number): void {
    // v1.0.37: 快捷键操作时显式确认目标，避免被其它事件干扰。
    this.trackActiveMedia(el);
    const duration = Number.isFinite(el.duration) ? el.duration : Infinity;
    const next = el.currentTime + delta;
    el.currentTime = Math.max(0, Math.min(duration, next));
  }

  /**
   * 快捷键版"按住临时倍速"：按一次开启临时倍速，再按一次恢复原始倍速。
   * 用 WeakMap 记录每个媒体的原始 playbackRate，避免与按钮按住逻辑互相覆盖。
   */
  private toggleHoldSpeed(el: HTMLMediaElement): void {
    this.trackActiveMedia(el);
    if (this.holdSpeedOrigins.has(el)) {
      const orig = this.holdSpeedOrigins.get(el)!;
      el.playbackRate = orig;
      this.holdSpeedOrigins.delete(el);
    } else {
      this.holdSpeedOrigins.set(el, el.playbackRate);
      el.playbackRate = this.settings.tempSpeed;
    }
  }

  private togglePlayPause(el: HTMLMediaElement): void {
    this.trackActiveMedia(el);
    if (el.paused) {
      void el.play();
    } else {
      el.pause();
    }
  }

  // ------------------------------------------------------------------
  // v1.0.38: 顺序播放 + 切换提示音
  // ------------------------------------------------------------------

  /**
   * 找当前媒体所在 Markdown 视图里的下一个媒体元素并播放。
   *
   * 算法：
   * 1. 向上找最近的 `.workspace-leaf-content`（Obsidian Markdown 视图容器）；
   * 2. 在该容器里查所有 `audio`/`video` 元素；
   * 3. 用 `compareDocumentPosition` 按 DOM 顺序排序；
   * 4. 找当前媒体之后的下一个媒体；
   * 5. 播放提示音（如果启用）→ 调 `next.play()`。
   */
  private async playSequentialNext(mediaEl: HTMLMediaElement): Promise<void> {
    const view = mediaEl.closest(".workspace-leaf-content");
    if (!view) return;

    // 在容器里找所有 media 元素，过滤掉 src 为空的（未加载）
    const medias = Array.from(
      view.querySelectorAll<HTMLMediaElement>("audio, video")
    );
    if (medias.length < 2) return;

    // 按 DOM 顺序排序
    medias.sort((a, b) => {
      if (a === b) return 0;
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });

    const idx = medias.indexOf(mediaEl);
    if (idx === -1) return;
    if (idx >= medias.length - 1) return; // 已是最后一个

    const next = medias[idx + 1];

    // 切换前播提示音（如果启用）
    if (this.settings.sequentialPlayTone) {
      await this.playTransitionTone();
    }

    // 滚动下一个媒体进入视野（用户体验更好）
    try {
      next.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {
      /* ignore */
    }

    // 播放下一个
    try {
      await next.play();
      // 自动切换是插件主动改变播放对象，给一条文字反馈（不只依赖提示音）
      new Notice(t("noticeSequentialNext"));
    } catch (e) {
      console.warn("[media-speed-enhancer] sequential next play failed:", e);
      // 移动端看不到控制台：用户主动开启的顺序播放失败时必须可见
      new Notice(t("errSequentialPlay"));
    }
  }

  /**
   * 用 Web Audio API 播放 660Hz 短促提示音（约 0.3s）。
   * 用完后自动释放 AudioContext。
   */
  private async playTransitionTone(): Promise<void> {
    try {
      const Ctor: typeof AudioContext =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext!;
      if (!Ctor) return;
      const ctx = new Ctor();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = "sine";
      osc.frequency.value = 660;
      const t0 = ctx.currentTime;
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(0.18, t0 + 0.02);
      gain.gain.linearRampToValueAtTime(0, t0 + 0.3);
      osc.start(t0);
      osc.stop(t0 + 0.32);
      // 等提示音结束后释放 AudioContext
      osc.onended = () => {
        ctx.close().catch(() => undefined);
      };
    } catch {
      // 提示音是增强体验，失败不影响主流程
    }
  }

  // ------------------------------------------------------------------
  // 设置变更后重建现有工具栏
  // ------------------------------------------------------------------

  /** 根据当前设置重建所有已注入的工具栏。 */
  async refreshAllToolbars(): Promise<void> {
    this.refreshCommandsIfNeeded();
    // 先移除所有已有 toolbar，再全量重新注入，确保设置变更立即生效。
    const existingCleanups = [...this.allCleanups];
    for (const cleanup of existingCleanups) {
      for (const fn of cleanup.cleanups) {
        try { fn(); } catch { /* ignore */ }
      }
      try { cleanup.controlsWrap.remove(); } catch { /* ignore */ }
    }
    this.allCleanups.clear();
    // 清除 injectedMap，让所有 media 可重新注入
    // (WeakMap 条目通过重新 set 覆盖)

    // 重新注入（主窗口 + 所有 popout 窗口）
    for (const doc of this.trackedDocuments) {
      const allMedia = doc.querySelectorAll<HTMLMediaElement>("audio, video");
      for (const el of Array.from(allMedia)) {
        try {
          this.tryInject(el);
        } catch (e) {
          console.warn("[media-speed-enhancer] inject error:", e);
        }
      }
    }
  }

  // ------------------------------------------------------------------
  // 扫描 + 注入
  // ------------------------------------------------------------------

  /**
   * v1.0.2: MutationObserver 回调。
   * - 对每个 added node 自身如果是 media 则注入
   * - 递归扫描新节点内嵌套的 audio/video（防止父容器被整体替换时漏掉）
   */
  private handleMutations(mutations: MutationRecord[]): void {
    for (const mutation of mutations) {
      for (const node of Array.from(mutation.addedNodes)) {
        if (!node.instanceOf(HTMLElement)) continue;
        try {
          // scanAndInject 会处理节点自身（如果是 media）及其内部所有嵌套 media
          this.scanAndInject(node);
        } catch (e) {
          console.warn("[media-speed-enhancer] observer scan error:", e);
        }
      }
    }
  }

  /**
   * v1.0.2: 全量扫描所有 media 元素并尝试注入。
   * 用于轮询兜底和 refreshAllToolbars 重新注入路径。
   */
  private scanAllMedia(): void {
    for (const doc of this.trackedDocuments) {
      const allMedia = doc.querySelectorAll<HTMLMediaElement>("audio, video");
      for (const el of Array.from(allMedia)) {
        try {
          this.tryInject(el);
        } catch (e) {
          console.warn("[media-speed-enhancer] scanAllMedia error:", e);
        }
      }
    }
  }

  /**
   * v1.0.2: 启动轮询兜底。启动后 POLLING_DURATION_MS 毫秒内每 POLLING_INTERVAL_MS 毫秒
   * 执行一次 scanAllMedia()，捕获 MutationObserver 漏掉的动态媒体插入。
   * 结束后自动停止；onunload 中通过 clearTimeout 清理。
   */
  private startPollingFallback(): void {
    let count = 0;
    const maxPolls = Math.ceil(POLLING_DURATION_MS / POLLING_INTERVAL_MS);
    const poll = () => {
      try {
        this.scanAllMedia();
      } catch (e) {
        console.warn("[media-speed-enhancer] polling error:", e);
      }
      count++;
      if (count < maxPolls) {
        this.pollingTimer = window.setTimeout(poll, POLLING_INTERVAL_MS);
      } else {
        this.pollingTimer = null;
      }
    };
    // 立即先跑一次，然后进入定时循环
    poll();
  }

  private scanAndInject(root: Element | Document): void {
    if (root.instanceOf(HTMLMediaElement)) {
      this.tryInject(root);
    }
    const mediaEls = root.querySelectorAll<HTMLMediaElement>("audio, video");
    for (const el of Array.from(mediaEls)) {
      this.tryInject(el);
    }
  }

  private tryInject(mediaEl: HTMLMediaElement): void {
    // v1.0.29: 任何时候都先登记一次 metadata/durationchange 监听，
    // 以便 metadata 尚未就绪时延后判断“最短时长过滤”。
    this.scheduleDurationRecheck(mediaEl);

    if (!this.shouldInject(mediaEl)) {
      // v1.0.31: 若媒体已经被注入了按钮，但当前条件不再满足
      // （如刚启用“最短时长过滤”），则主动清理，避免遗留按钮。
      this.removeInjectedIfPresent(mediaEl);
      return;
    }

    // P1-10: 检查已注入条目是否还有效（DOM 可能被替换）
    const existing = this.injectedMap.get(mediaEl);
    if (existing) {
      if (
        existing.toolbar.isConnected &&
        existing.controlsWrap.isConnected
      ) {
        return; // 有效，无需重复注入
      }
      // 失效：清理旧条目
      this.removeCleanup(existing, mediaEl);
    }

    this.injectToolbar(mediaEl);
  }

  private removeInjectedIfPresent(mediaEl: HTMLMediaElement): void {
    const existing = this.injectedMap.get(mediaEl);
    if (!existing) return;
    this.removeCleanup(existing, mediaEl);
  }

  /**
   * v1.0.29: 监听 media 的 loadedmetadata / durationchange 事件。
   * 当初次扫描时元数据尚未就绪（mediaEl.duration === NaN），会在元数据
   * 可用后再次尝试注入，从而让“最短时长过滤”真正生效。
   * 通过 WeakSet 防止对同一元素重复绑定。
   */
  private readonly durationRecheckSet: WeakSet<HTMLMediaElement> = new WeakSet();

  private scheduleDurationRecheck(mediaEl: HTMLMediaElement): void {
    if (this.durationRecheckSet.has(mediaEl)) return;
    this.durationRecheckSet.add(mediaEl);
    const retry = () => {
      this.tryInject(mediaEl);
    };
    const events: Array<keyof HTMLMediaElementEventMap> = [
      "loadedmetadata",
      "durationchange",
      "canplay",
    ];
    for (const evt of events) {
      mediaEl.addEventListener(evt, retry, { once: true });
    }
  }

  private removeCleanup(
    cleanup: ToolbarCleanup,
    mediaEl?: HTMLMediaElement
  ): void {
    for (const fn of cleanup.cleanups) {
      try {
        fn();
      } catch {
        /* ignore */
      }
    }
    // v1.0.3: controls-wrap 包含 anchorWrap + toolbar，移除 controlsWrap 自动清空
    try {
      cleanup.controlsWrap.remove();
    } catch {
      /* ignore */
    }
    this.allCleanups.delete(cleanup);
    if (mediaEl !== undefined) {
      this.injectedMap.delete(mediaEl);
    }
  }

  private shouldInject(mediaEl: HTMLMediaElement): boolean {
    if (mediaEl.closest("iframe") !== null) return false;
    const inObsidianScope = mediaEl.closest(
      ".view-content, .workspace-leaf-content, .markdown-rendered, .internal-embed, .media-embed"
    );
    if (inObsidianScope === null) return false;

    // v1.0.12: 最短时长过滤
    if (
      this.settings.enableMinDuration &&
      Number.isFinite(mediaEl.duration) &&
      mediaEl.duration < this.settings.minDurationSeconds
    ) {
      return false;
    }

    return true;
  }

  // ------------------------------------------------------------------
  // 工具栏构造
  // ------------------------------------------------------------------

  private findContainer(mediaEl: HTMLMediaElement): HTMLElement | null {
    const selectors = [
      ".internal-embed",
      ".video-container",
      ".audio-container",
      ".media-embed",
      "[class*='media']",
      ".view-content",
    ];
    for (const sel of selectors) {
      const found = mediaEl.closest<HTMLElement>(sel);
      if (found) return found;
    }
    return mediaEl.parentElement;
  }

  /**
   * v1.0.1 hotfix: 放开会裁剪工具栏的媒体嵌入容器（overflow: hidden / clip）。
   * 滚动容器（overflow-y: auto / scroll）一律跳过 —— 阅读视图的
   * `.markdown-preview-view.markdown-rendered` 正是滚动容器，被改成
   * overflow: visible 后整页无法滚动（issue #1）。
   * 同步强制 position: relative，确保 absolute 定位有参照。
   * v1.0.40: 改用 CSS 工具类（styles.css）实现，不再写 inline style。
   */
  private ensureAncestorsVisible(mediaEl: HTMLElement): void {
    const targetClassSubstrings = [
      "internal-embed",
      "markdown-embed",
      "video-container",
      "audio-container",
      "media-embed",
    ];
    const doc = mediaEl.ownerDocument ?? activeDocument;
    const view = doc.defaultView ?? activeWindow;
    let el: HTMLElement | null = mediaEl.parentElement;
    let depth = 0;
    while (el && el !== doc.body && depth < 12) {
      const cls = (el.className && typeof el.className === "string") ? el.className : "";
      if (cls && targetClassSubstrings.some((sub) => cls.includes(sub))) {
        const computed = view.getComputedStyle(el);
        const overflowY = computed.overflowY;
        if (overflowY !== "auto" && overflowY !== "scroll") {
          if (overflowY === "hidden" || overflowY === "clip") {
            el.addClass(CLS.ancestorOverflowVisible);
          }
          if (computed.position === "static") {
            el.addClass(CLS.ancestorRelative);
          }
        }
      }
      el = el.parentElement;
      depth++;
    }
  }

  private injectToolbar(mediaEl: HTMLMediaElement): void {
    const container = this.findContainer(mediaEl);
    if (!container) return;

    container.classList.add(CLS.container);
    // v1.0.40: position: relative 由 styles.css 的 .mse-container 提供，
    // 不再按需写 inline style（静态样式统一走 CSS 类）。

    // v1.0.1 hotfix: 强制祖先链 overflow: visible，避免工具栏被裁剪
    this.ensureAncestorsVisible(mediaEl);

    // v1.0.3: 不再强制设置 mediaEl inline style，让 styles.css 的 flex+transition 处理
    // 这样 audio 元素宽度变化可以平滑动画（hover wrap 时 width: calc(100% - 56px - 156px)）

    // v1.0.3: 创建 controls-wrap 容器把 anchor + toolbar 包在一起，
    // 这样 hover 任一都能触发展开动画
    const controlsWrap = createDiv({ cls: CLS.controlsWrap });

    // 触摸设备没有 hover：自动隐藏会让四个按钮永远唤不出，
    // 因此触摸设备（无 hover 能力）无视 toolbarAutoHide，常驻展开。
    const view = container.ownerDocument.defaultView ?? window;
    const supportsHover =
      typeof view.matchMedia === "function"
        ? view.matchMedia("(hover: hover)").matches
        : true;
    const autoHide = this.settings.toolbarAutoHide && supportsHover;

    // 统一使用“工具栏自动隐藏”控制展开行为，避免与“始终展开”重复。
    if (!autoHide) {
      controlsWrap.classList.add("mse-always-expand");
    }

    // v1.0.10: 移除 anchor-wrap div，直接把 anchor 按钮放进 controls-wrap

    // toolbar 包含其余按钮（默认收起，hover wrap 时展开动画）
    const { toolbar, leftCluster } = this.createToolbarSkeleton();
    if (this.settings.toolbarAutoHide) {
      toolbar.classList.add(CLS.toolbarAutoHide);
    }

    const anchor = this.createAnchorButton(mediaEl);

    // v1.0.36: 追踪"当前/最近使用"的媒体，供快捷键命令定位目标。
    // v1.0.37: 不监听 ratechange——倍速变化是被动副作用（globalSync、
    // 其它插件、恢复倍速等都会触发），会让 lastActiveMedia 被其它媒体抢走，
    // 导致快捷键突然作用到别的音频。只保留用户主动交互信号。
    const activeBag = new ListenerBag();
    activeBag.add(mediaEl, "play", () => this.trackActiveMedia(mediaEl));
    activeBag.add(mediaEl, "pause", () => this.trackActiveMedia(mediaEl));
    activeBag.add(mediaEl, "click", () => this.trackActiveMedia(mediaEl));

    // v1.0.38: 顺序播放——音频 ended 后自动播放同 Markdown 视图中的下一个媒体。
    // 监听始终挂载（不受 enableSequentialPlay 影响），回调里读最新设置，
    // 这样用户切换设置不需要重渲染已存在的工具栏。
    activeBag.add(mediaEl, "ended", () => {
      if (!this.settings.enableSequentialPlay) return;
      this.playSequentialNext(mediaEl).catch(() => undefined);
    });

    // v1.0.27: 按 settings.buttonOrder 顺序，根据 enabledButtons 创建启用的按钮
    const orderedEnabled: ButtonResult[] = [];
    for (const id of this.settings.buttonOrder) {
      if (!this.settings.enabledButtons[id]) continue;
      let btn: ButtonResult | null = null;
      switch (id) {
        case "skipBack":
          btn = this.createSkipButton(mediaEl, "back");
          break;
        case "skipForward":
          btn = this.createSkipButton(mediaEl, "forward");
          break;
        case "holdSpeed":
          btn = this.createHoldSpeedButton(mediaEl);
          break;
        case "playPause":
          btn = this.createPlayPauseButton(mediaEl);
          break;
      }
      if (btn) orderedEnabled.push(btn);
    }

    // 把启用的按钮按顺序添加到 cluster
    for (const btn of orderedEnabled) {
      leftCluster.appendChild(btn.btn);
    }

    toolbar.appendChild(leftCluster);

    // 把 anchor + toolbar 一起放进 controls-wrap
    controlsWrap.appendChild(anchor.btn);
    controlsWrap.appendChild(toolbar);

    container.appendChild(controlsWrap);

    // v1.0.25: 完全用 JS 控制 wrap width 和 audio margin-left
    // 1. mouseenter/leave 立即设置 toolbar 目标 width（CSS transition 同步启动）
    // 2. 同时设置 audio margin-left 到目标值（CSS transition 同步启动）
    // 3. transition 完全由 CSS 控制（都在 0.25s 同一 easing）
    // Wave 2: 容器放不下单行控件组 + 最小媒体宽度时切换为「控件换行在上、媒体整行在下」
    // 的窄布局，避免工具栏与原生播放器被右缘裁掉。

    // 尺寸从 .mse-container 的 CSS 变量读取（styles.css 是唯一事实来源），
    // 避免 JS 与 CSS 各写一套数字 —— 窄屏曾把按钮缩到 36px，
    // 而 JS 仍按 40px 计算，导致工具栏盖住原生控制条或留下空白。
    const computed = view.getComputedStyle(container);
    const readPx = (name: string, fallback: number): number => {
      const value = Number.parseFloat(computed.getPropertyValue(name));
      return Number.isFinite(value) ? value : fallback;
    };
    const BUTTON_SIZE = readPx("--mse-btn-size", 44);
    const ANCHOR_WIDTH = readPx("--mse-anchor-width", 60);
    const GAP = readPx("--mse-gap", 4);
    const PADDING_LEFT = readPx("--mse-wrap-padding", 4);
    const RIGHT_GAP = readPx("--mse-right-gap", 4);

    // 只按实际创建的按钮计算展开宽度；关闭的按钮不会留下空白占位。
    const computeToolbarWidth = () => {
      const buttonCount = orderedEnabled.length;
      return buttonCount === 0
        ? 0
        : buttonCount * BUTTON_SIZE + (buttonCount - 1) * GAP;
    };

    const computeWrapWidth = (toolbarWidth: number) => {
      return PADDING_LEFT + ANCHOR_WIDTH + GAP + toolbarWidth;
    };

    const setAudioPosition = (wrapWidth: number) => {
      const targetLeft = wrapWidth + RIGHT_GAP;
      mediaEl.style.marginLeft = `${targetLeft}px`;
      mediaEl.style.width = `calc(100% - ${targetLeft}px)`;
    };

    const singleRowWrapWidth = computeWrapWidth(computeToolbarWidth());
    let expandedState = !autoHide;

    const updateLayout = () => {
      const toolbarWidth = expandedState ? computeToolbarWidth() : 0;
      const wrapWidth = computeWrapWidth(toolbarWidth);
      const containerWidth =
        container.clientWidth || container.getBoundingClientRect().width;
      const narrow = shouldUseNarrowLayout(
        containerWidth,
        singleRowWrapWidth,
        RIGHT_GAP
      );

      container.classList.toggle(CLS.containerNarrow, narrow);
      controlsWrap.classList.toggle(CLS.controlsExpanded, expandedState);

      if (narrow) {
        // 窄布局由 CSS 负责换行与整行媒体，清掉 JS 写入的宽度/边距。
        controlsWrap.style.removeProperty("width");
        toolbar.style.removeProperty("width");
        mediaEl.style.removeProperty("margin-left");
        mediaEl.style.removeProperty("width");
        return;
      }

      controlsWrap.style.width = `${wrapWidth}px`;
      toolbar.style.width = `${toolbarWidth}px`;
      setAudioPosition(wrapWidth);
    };

    const setExpanded = (expanded: boolean) => {
      expandedState = expanded;
      updateLayout();
    };

    updateLayout();

    const resizeObserver = new ResizeObserver(() => {
      updateLayout();
    });
    resizeObserver.observe(container);

    // 自动隐藏关闭（或触摸设备）时常驻展开；
    // 桌面开启自动隐藏时：mouse hover 展开，另外触摸/笔按下也能展开，
    // 点击控件组外部时收起（混合设备上触摸没有 mouseleave）。
    const doc = container.ownerDocument;
    const onWrapEnter = () => setExpanded(true);
    const onWrapLeave = () => setExpanded(false);
    const onWrapPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse") return;
      setExpanded(true);
    };
    const onDocPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse") return;
      const target = e.target as Node | null;
      if (target && controlsWrap.contains(target)) return;
      setExpanded(false);
    };
    if (autoHide) {
      controlsWrap.addEventListener("mouseenter", onWrapEnter);
      controlsWrap.addEventListener("mouseleave", onWrapLeave);
      controlsWrap.addEventListener("pointerdown", onWrapPointerDown);
      doc.addEventListener("pointerdown", onDocPointerDown, true);
    }

    const cleanupEntry: ToolbarCleanup = {
      toolbar,
      controlsWrap,
      cleanups: [
        anchor.cleanups,
        ...orderedEnabled.map((b) => b.cleanups),
        () => activeBag.clear(),
        () => {
          // v1.0.25: 清理 inline style 和事件监听
          resizeObserver.disconnect();
          controlsWrap.removeEventListener("mouseenter", onWrapEnter);
          controlsWrap.removeEventListener("mouseleave", onWrapLeave);
          controlsWrap.removeEventListener("pointerdown", onWrapPointerDown);
          doc.removeEventListener("pointerdown", onDocPointerDown, true);
          controlsWrap.style.removeProperty("width");
          toolbar.style.removeProperty("width");
          mediaEl.style.removeProperty("margin-left");
          mediaEl.style.removeProperty("width");
          container.classList.remove(CLS.container, CLS.containerNarrow);
          controlsWrap.classList.remove(CLS.controlsExpanded);
        },
      ].flat(),
    };
    this.allCleanups.add(cleanupEntry);
    this.injectedMap.set(mediaEl, cleanupEntry);
  }

  /**
   * v1.0.3: 仅创建 toolbar + 左 cluster；右 cluster 不再创建。
   */
  private createToolbarSkeleton(): {
    toolbar: HTMLElement;
    leftCluster: HTMLElement;
  } {
    const toolbar = createDiv({ cls: CLS.toolbar });
    const leftCluster = createDiv({ cls: CLS.clusterLeft });

    return { toolbar, leftCluster };
  }

  // ------------------------------------------------------------------
  // 各按钮实现（全部使用 ListenerBag 收集 listener，保证配对移除）
  // ------------------------------------------------------------------

  private createAnchorButton(mediaEl: HTMLMediaElement): ButtonResult {
    const btn = createEl("button", { cls: `${CLS.btn} ${CLS.anchor}` });
    btn.type = "button";
    btn.setAttribute("aria-haspopup", "menu");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("data-tooltip-position", "top");

    // v1.0.9: 合并 speed 文本 + 下拉图标到一个圆角矩形按钮
    const speedSpan = btn.createSpan({ cls: CLS.anchorSpeed });
    speedSpan.setText(`${formatRate(mediaEl.playbackRate)}×`);

    // 下拉 chevron 用 lucide 图标，跟随主题的 --icon-size / --icon-color
    const iconSpan = btn.createSpan({ cls: CLS.anchorIcon });
    setIcon(iconSpan, "chevron-down");

    const renderSpeed = () => {
      const rateText = `${formatRate(mediaEl.playbackRate)}×`;
      speedSpan.textContent = rateText;
      btn.setAttribute("aria-label", t("ariaAnchor", { rate: rateText }));
    };
    renderSpeed();

    const bag = new ListenerBag();
    // v1.0.9: anchor 点击/右键直接打开倍速菜单（替代独立的 adjust-speed 按钮）
    const openMenu = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      this.showAdjustMenu(mediaEl, btn);
    };

    const onRateChange = () => {
      renderSpeed();
      if (this.settings.globalSync) {
        this.applyGlobalRate(mediaEl.playbackRate, mediaEl);
      }
    };

    bag.add(btn, "click", openMenu);
    bag.add(btn, "contextmenu", openMenu);
    bag.add(mediaEl, "ratechange", onRateChange);

    return {
      btn,
      cleanups: [() => bag.clear()],
    };
  }

  /**
   * v1.0.8: 全局倍速同步。
   * 把 rate 应用到所有未在 excludeEl 中的 HTMLMediaElement。
   * 用「下一帧」setTimeout 避免同步触发其他媒体的 ratechange 链式回调。
   */
  private applyGlobalRate(rate: number, excludeEl: HTMLMediaElement): void {
    window.setTimeout(() => {
      const all = excludeEl.ownerDocument.querySelectorAll<HTMLMediaElement>(
        "audio, video"
      );
      for (const el of Array.from(all)) {
        if (el === excludeEl) continue;
        if (el.playbackRate === rate) continue;
        try {
          el.playbackRate = rate;
        } catch {
          /* ignore */
        }
      }
    }, 0);
  }

  private createSkipButton(
    mediaEl: HTMLMediaElement,
    direction: "back" | "forward"
  ): ButtonResult {
    const isBack = direction === "back";
    const btn = createEl("button", {
      cls: `${CLS.btn} ${isBack ? CLS.skipBack : CLS.skipForward}`,
    });
    btn.type = "button";
    const label = isBack
      ? t("skipBackBtn", { n: this.settings.skipSeconds })
      : t("skipFwdBtn", { n: this.settings.skipSeconds });
    // v1.0.8: 只用 aria-label 避免双 tooltip
    btn.setAttribute("aria-label", label);
    btn.setAttribute("data-tooltip-position", "top");
    setIcon(btn, isBack ? "rewind" : "fast-forward");

    const bag = new ListenerBag();
    const skip = this.settings.skipSeconds;
    const onClick = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const delta = isBack ? -skip : skip;
      const duration = Number.isFinite(mediaEl.duration)
        ? mediaEl.duration
        : Infinity;
      const next = mediaEl.currentTime + delta;
      mediaEl.currentTime = Math.max(0, Math.min(duration, next));
    };
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    bag.add(btn, "click", onClick);
    bag.add(btn, "contextmenu", onContextMenu);

    return { btn, cleanups: [() => bag.clear()] };
  }

  /**
   * 按住倍速按钮（P1-2 修复）
   * - 所有 pointer/mouse 监听通过 ListenerBag 收集
   * - document 兜底监听也加入 bag
   * - cleanup 一次性移除全部
   */
  private createHoldSpeedButton(mediaEl: HTMLMediaElement): ButtonResult {
    const btn = createEl("button", { cls: `${CLS.btn} ${CLS.holdSpeed}` });
    btn.type = "button";
    // v1.0.8: 只用 aria-label（避免原生+自定义双 tooltip）
    btn.setAttribute("aria-label", t("ariaTempSpeed"));
    btn.setAttribute("data-tooltip-position", "top");
    setIcon(btn, "gauge");

    let holding = false;
    let originalRate = 1.0;
    let activePointerId: number | null = null;

    const startHold = (e: Event) => {
      const pe = e as PointerEvent;
      if (
        "button" in pe &&
        typeof pe.button === "number" &&
        pe.button !== 0
      )
        return;
      if (holding) return;
      holding = true;
      originalRate = mediaEl.playbackRate;
      mediaEl.playbackRate = this.settings.tempSpeed;
      btn.classList.add(CLS.active);
      if (
        typeof pe.pointerId === "number" &&
        typeof btn.setPointerCapture === "function"
      ) {
        try {
          btn.setPointerCapture(pe.pointerId);
          activePointerId = pe.pointerId;
        } catch {
          /* ignore */
        }
      }
    };

    const endHold = () => {
      if (!holding) return;
      holding = false;
      mediaEl.playbackRate = originalRate;
      btn.classList.remove(CLS.active);
      if (
        activePointerId !== null &&
        typeof btn.releasePointerCapture === "function"
      ) {
        try {
          btn.releasePointerCapture(activePointerId);
        } catch {
          /* ignore */
        }
        activePointerId = null;
      }
    };

    const bag = new ListenerBag();
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const docUpHandler = () => {
      if (holding) endHold();
    };

    // 按钮监听（pointer 或 mouse，二选一）
    if (this.settings.enableTouchOptimization) {
      bag.add(btn, "pointerdown", startHold);
      bag.add(btn, "pointerup", endHold);
      bag.add(btn, "pointerleave", endHold);
      bag.add(btn, "pointercancel", endHold);
    } else {
      bag.add(btn, "mousedown", startHold);
      bag.add(btn, "mouseup", endHold);
      bag.add(btn, "mouseleave", endHold);
    }
    bag.add(btn, "contextmenu", onContextMenu);

    // 媒体所在文档的兜底监听（popout 窗口里是它自己的 document）
    const ownerDocument = mediaEl.ownerDocument;
    bag.add(ownerDocument, "pointerup", docUpHandler);
    bag.add(ownerDocument, "pointercancel", docUpHandler);

    return {
      btn,
      cleanups: [
        () => {
          if (holding) endHold();
          bag.clear();
        },
      ],
    };
  }

  // v1.0.9: 删除了独立的 createAdjustSpeedButton——功能已合并到 anchor 按钮

  /**
   * v1.0.13: 播放/暂停按钮
   * 切换 media 播放/暂停状态，图标随状态变化
   */
  private createPlayPauseButton(mediaEl: HTMLMediaElement): ButtonResult {
    const btn = createEl("button", { cls: `${CLS.btn} ${CLS.playPause}` });
    btn.type = "button";
    btn.setAttribute("aria-label", t("ariaPlayPause"));
    btn.setAttribute("data-tooltip-position", "top");

    const renderIcon = () => {
      btn.empty();
      setIcon(btn, mediaEl.paused ? "play" : "pause");
    };
    renderIcon();

    const bag = new ListenerBag();
    const onClick = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (mediaEl.paused) {
        void mediaEl.play();
      } else {
        mediaEl.pause();
      }
    };
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const onPlay = () => renderIcon();
    const onPause = () => renderIcon();

    bag.add(btn, "click", onClick);
    bag.add(btn, "contextmenu", onContextMenu);
    bag.add(mediaEl, "play", onPlay);
    bag.add(mediaEl, "pause", onPause);

    return {
      btn,
      cleanups: [() => bag.clear()],
    };
  }

  // ------------------------------------------------------------------
  // 调整倍速菜单（P1-1, P1-2, P1-3, P1-9 修复）
  // ------------------------------------------------------------------

  private showAdjustMenu(
    mediaEl: HTMLMediaElement,
    anchorBtn: HTMLElement
  ): void {
    // 已在该按钮上打开 → toggle 关闭
    if (this.openMenu && this.openMenu.button === anchorBtn) {
      this.closeMenu();
      return;
    }
    this.closeMenu();

    // P1-2: cleanups 数组先声明，供后续各阶段统一收集监听器移除函数
    const cleanups: Array<() => void> = [];

    const anchorDocument = anchorBtn.ownerDocument;
    const anchorWindow = anchorDocument.defaultView ?? activeWindow;
    const menu = createDiv({ cls: CLS.menu });
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", t("menuTitle"));
    menu.id = `mse-menu-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;

    // P1-9: ARIA 关联
    anchorBtn.setAttribute("aria-expanded", "true");
    anchorBtn.setAttribute("aria-controls", menu.id);

    const currentRate = mediaEl.playbackRate;
    const speeds = this.settings.customSpeeds;
    const menuItems: HTMLButtonElement[] = [];
    let emptyAction: HTMLButtonElement | null = null;

    if (speeds.length === 0) {
      // 空态三件套：一句事实 + 一句怎么才会有 + 一个主行动
      menu.classList.add("mse-menu--empty");
      menu.createDiv({
        cls: "mse-menu-empty-title",
        text: t("menuEmptyTitle"),
      });
      menu.createDiv({
        cls: "mse-menu-empty-hint",
        text: t("menuEmptyHint"),
      });
      emptyAction = createEl("button", {
        cls: "mse-menu-item mse-menu-empty-action",
        attr: { type: "button", role: "menuitem" },
      });
      emptyAction.setText(t("menuOpenSettings"));
      const onEmptyClick = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        this.closeMenu(false);
        this.openPluginSettings();
      };
      emptyAction.addEventListener("click", onEmptyClick);
      const action = emptyAction;
      cleanups.push(() => action.removeEventListener("click", onEmptyClick));
      menu.appendChild(emptyAction);
    } else {
      for (const speed of speeds) {
        const item = createEl("button", { cls: CLS.menuItem });
        item.type = "button";
        item.setAttribute("role", "menuitemradio");
        item.tabIndex = -1; // 让 menu 容器成为 tab 焦点，方向键管理

        const isCurrent = isCurrentRate(currentRate, speed);
        item.setAttribute("aria-checked", String(isCurrent));
        if (isCurrent) item.classList.add(CLS.menuItemActive);

        const label = item.createSpan({ cls: CLS.menuSpeed });
        label.setText(`${formatRate(speed)}×`);

        const onClick = (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          mediaEl.playbackRate = speed;
          this.closeMenu();
        };
        item.addEventListener("click", onClick);
        cleanups.push(() => item.removeEventListener("click", onClick));

        menu.appendChild(item);
        menuItems.push(item);
      }
    }

    anchorDocument.body.appendChild(menu);

    // 定位：position: fixed 使用视口坐标。三列网格约 252px 高，
    // 在可用的一侧（下或上）完整展开；空间不足时在那一侧内部滚动，
    // 绝不跨越 anchor 去盖住触发器。
    const rect = anchorBtn.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const placement = computeMenuPlacement(
      rect,
      { width: menuRect.width, height: menuRect.height },
      { width: anchorWindow.innerWidth, height: anchorWindow.innerHeight }
    );
    menu.style.maxHeight = `${placement.maxHeight}px`;
    menu.style.top = `${placement.top}px`;
    menu.style.left = `${placement.left}px`;

    // 1) 菜单自身的 contextmenu 抑制
    const onMenuCtx = (e: Event) => e.preventDefault();
    menu.addEventListener("contextmenu", onMenuCtx);
    cleanups.push(() => menu.removeEventListener("contextmenu", onMenuCtx));

    // 2) P1-9: 键盘导航（三列网格：上下跳 3 格，左右跳 1 格）
    const activeItem = menuItems.find((it) =>
      it.classList.contains(CLS.menuItemActive)
    );
    let activeIndex = activeItem
      ? menuItems.indexOf(activeItem)
      : menuItems.length > 0
        ? 0
        : -1;

    const isNavKey = (key: string): key is MenuNavigationKey =>
      key === "ArrowLeft" ||
      key === "ArrowRight" ||
      key === "ArrowUp" ||
      key === "ArrowDown" ||
      key === "Home" ||
      key === "End";

    const onFocusIn = (e: FocusEvent) => {
      const idx = menuItems.findIndex((item) => item === e.target);
      if (idx >= 0) activeIndex = idx;
    };
    menu.addEventListener("focusin", onFocusIn);
    cleanups.push(() => menu.removeEventListener("focusin", onFocusIn));

    const onMenuKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.closeMenu();
        return;
      }
      if (e.key === "Tab") {
        // Tab 关闭菜单但不让本插件恢复焦点，让浏览器 Tab 自然导航
        this.closeMenu(false);
        return;
      }
      if (menuItems.length === 0 || !isNavKey(e.key)) return;
      e.preventDefault();
      const nextIndex = moveMenuIndex(
        activeIndex,
        e.key,
        menuItems.length,
        MENU_COLUMNS
      );
      if (nextIndex >= 0) {
        activeIndex = nextIndex;
        menuItems[nextIndex].focus();
      }
    };
    menu.addEventListener("keydown", onMenuKey);
    cleanups.push(() => menu.removeEventListener("keydown", onMenuKey));

    // 3) document 监听（P1-1, P1-2, P1-3 修复）
    const onDocPointer = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menu.contains(target)) return;
      // P1-3: 使用 contains() 处理 SVG/path 等子节点
      if (anchorBtn.contains(target)) return;
      this.closeMenu();
    };
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.closeMenu();
      }
    };

    // P1-1: 保存 timer id，回调内重新检查 openMenu 仍指向当前 menu
    let docListenersAttached = false;
    const setupDocListeners = () => {
      // 防御性：可能已被新的菜单/closeMenu 覆盖
      if (this.openMenu?.menu !== menu) return;
      anchorDocument.addEventListener("pointerdown", onDocPointer, true);
      anchorDocument.addEventListener("contextmenu", onDocPointer, true);
      anchorDocument.addEventListener("keydown", onDocKey, true);
      docListenersAttached = true;

      cleanups.push(() => {
        if (!docListenersAttached) return;
        anchorDocument.removeEventListener("pointerdown", onDocPointer, true);
        anchorDocument.removeEventListener("contextmenu", onDocPointer, true);
        anchorDocument.removeEventListener("keydown", onDocKey, true);
      });
    };
    const timer = window.setTimeout(setupDocListeners, 0);

    // P1-9: 打开时焦点移到当前激活项；没有项时移到空态主行动
    const focusTarget = activeItem || menuItems[0] || emptyAction;
    if (focusTarget) {
      // requestAnimationFrame 避免与 focus 流程竞争
      window.requestAnimationFrame(() => {
        try {
          focusTarget.scrollIntoView({ block: "nearest" });
          focusTarget.focus();
        } catch {
          /* ignore */
        }
      });
    }

    this.openMenu = {
      menu,
      button: anchorBtn,
      cleanupTimer: timer,
      previouslyFocused: anchorBtn,
      cleanups,
    };
  }

  /** 打开本插件的设置页（空态主行动使用）。 */
  private openPluginSettings(): void {
    const app = this.app as unknown as {
      setting?: { open?: () => void; openTabById?: (id: string) => void };
    };
    const setting = app.setting;
    if (!setting?.open || !setting.openTabById) {
      new Notice(t("errOpenSettings"));
      return;
    }
    setting.open();
    setting.openTabById(this.manifest.id);
  }

  private closeMenu(restoreFocus: boolean = true): void {
    if (!this.openMenu) return;
    const { menu, button, cleanupTimer, previouslyFocused, cleanups } =
      this.openMenu;

    // P1-1: 取消未触发的 timer（防止回调在关菜单后注册监听）
    window.clearTimeout(cleanupTimer);

    // 执行所有 cleanups（移除监听 + 移除菜单项 DOM）
    for (const fn of cleanups) {
      try {
        fn();
      } catch (e) {
        console.warn("[media-speed-enhancer] menu cleanup error:", e);
      }
    }

    // 移除菜单 DOM
    try {
      menu.remove();
    } catch {
      /* ignore */
    }

    // P1-9: 复位 ARIA
    try {
      button.setAttribute("aria-expanded", "false");
      button.removeAttribute("aria-controls");
    } catch {
      /* ignore */
    }

    // P1-9: 恢复焦点（仅在非 Tab 路径下；Tab 让浏览器自然导航）
    if (restoreFocus && previouslyFocused && previouslyFocused.isConnected) {
      try {
        previouslyFocused.focus();
      } catch {
        /* ignore */
      }
    }

    this.openMenu = null;
  }
}

// ----------------------------------------------------------------------------
// 工具函数
// ----------------------------------------------------------------------------

// formatRate 已移到 src/speed.ts（纯逻辑，便于单测）。
