/**
 * 祖先容器 overflow 改写的回归守卫（线上 issue #1）。
 *
 * ## 这个文件在防什么
 *
 * 阅读视图的滚动容器是 `.markdown-preview-view.markdown-rendered`，
 * 宿主给它的规则是 `overflow-y: auto`（取自本机 obsidian.asar）。
 * `ensureAncestorsVisible` 曾按类名子串命中 `markdown-rendered`，
 * 给这个滚动容器加上 `.mse-ancestor-overflow-visible`；
 * 插件 CSS 用 `.mse-ancestor-overflow-visible.mse-ancestor-overflow-visible`
 * (0,2,0) 写 `overflow: visible`，压过宿主的 (0,1,0) `overflow-y: auto`，
 * 阅读视图因此失去滚动能力（标题：阅读模式下启用插件，页面会卡住）。
 *
 * 修法：只对 overflow-y 为 hidden / clip 的嵌入容器放开；
 * 滚动容器（auto / scroll）与宿主最外层容器（markdown-rendered / view-content）
 * 一律不碰。
 */
import { describe, it, expect, afterEach } from "vitest";
import MediaSpeedEnhancerPlugin from "@main";

class FakeElement {
  className: string;
  parentElement: FakeElement | null = null;
  added: string[] = [];

  constructor(className = "") {
    this.className = className;
  }

  addClass(cls: string): void {
    this.added.push(cls);
  }

  hasClass(cls: string): boolean {
    return this.added.includes(cls);
  }
}

const body = new FakeElement("body");
body.parentElement = null;

/** 每个假元素的 computed style。 */
const styles = new WeakMap<object, { overflowY: string; position: string }>();

function styleOf(el: FakeElement, overflowY: string, position = "static"): void {
  styles.set(el, { overflowY, position });
}

/** 建一条祖先链：mediaEl 的 parentElement 依次向上。 */
function chain(...ancestors: FakeElement[]): FakeElement {
  const media = new FakeElement("audio");
  let child = media;
  for (const ancestor of ancestors) {
    ancestor.parentElement = child.parentElement;
    child.parentElement = ancestor;
    child = ancestor;
  }
  ancestors[ancestors.length - 1].parentElement = body as unknown as FakeElement;
  return media;
}

function makePlugin(): MediaSpeedEnhancerPlugin {
  return new (MediaSpeedEnhancerPlugin as any)({
    vault: {},
    workspace: {},
  }) as MediaSpeedEnhancerPlugin;
}

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const globalsRecord = globalThis as unknown as Record<string, unknown>;
const originalActiveWindow = globalsRecord.activeWindow;
const originalActiveDocument = globalsRecord.activeDocument;

const fakeWindow = {
  getComputedStyle(el: FakeElement) {
    return styles.get(el) ?? { overflowY: "visible", position: "static" };
  },
};
const fakeDocument = { body, defaultView: fakeWindow };

function setGlobal(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value,
  });
}

function installDomStubs(): void {
  setGlobal("document", fakeDocument);
  setGlobal("window", fakeWindow);
  setGlobal("activeDocument", fakeDocument);
  setGlobal("activeWindow", fakeWindow);
}

afterEach(() => {
  setGlobal("document", originalDocument);
  setGlobal("window", originalWindow);
  setGlobal("activeDocument", originalActiveDocument);
  setGlobal("activeWindow", originalActiveWindow);
});

function runAncestorVisibility(mediaEl: FakeElement): void {
  installDomStubs();
  (
    makePlugin() as unknown as {
      ensureAncestorsVisible: (el: HTMLElement) => void;
    }
  ).ensureAncestorsVisible(mediaEl as unknown as HTMLElement);
}

const OVERFLOW_CLASS = "mse-ancestor-overflow-visible";
const RELATIVE_CLASS = "mse-ancestor-position-relative";

describe("ensureAncestorsVisible / 阅读视图滚动容器不被改写（issue #1）", () => {
  it("overflow-y: auto 的 .markdown-preview-view.markdown-rendered 不被加上 overflow 类", () => {
    const embed = new FakeElement("internal-embed media-embed");
    const sizer = new FakeElement("markdown-preview-sizer");
    const preview = new FakeElement("markdown-preview-view markdown-rendered");
    styleOf(embed, "visible");
    styleOf(sizer, "visible");
    styleOf(preview, "auto");

    const media = chain(embed, sizer, preview);
    runAncestorVisibility(media);

    expect(preview.hasClass(OVERFLOW_CLASS)).toBe(false);
    expect(preview.hasClass(RELATIVE_CLASS)).toBe(false);
  });

  it("overflow-y: scroll 的祖先同样跳过", () => {
    const scroller = new FakeElement("internal-embed");
    styleOf(scroller, "scroll");

    const media = chain(scroller);
    runAncestorVisibility(media);

    expect(scroller.added).toEqual([]);
  });

  it("overflow-y: hidden 的嵌入容器仍被放开（工具栏不被裁剪）", () => {
    const embed = new FakeElement("internal-embed media-embed");
    styleOf(embed, "hidden", "static");

    const media = chain(embed);
    runAncestorVisibility(media);

    expect(embed.hasClass(OVERFLOW_CLASS)).toBe(true);
    expect(embed.hasClass(RELATIVE_CLASS)).toBe(true);
  });

  it("overflow-y: clip 的嵌入容器同样被放开", () => {
    const embed = new FakeElement("video-container");
    styleOf(embed, "clip", "relative");

    const media = chain(embed);
    runAncestorVisibility(media);

    expect(embed.hasClass(OVERFLOW_CLASS)).toBe(true);
    expect(embed.hasClass(RELATIVE_CLASS)).toBe(false);
  });

  it("宿主最外层容器 .view-content 不被改写", () => {
    const viewContent = new FakeElement("view-content");
    styleOf(viewContent, "hidden");

    const media = chain(viewContent);
    runAncestorVisibility(media);

    expect(viewContent.added).toEqual([]);
  });
});
