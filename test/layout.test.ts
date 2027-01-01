/**
 * 窄布局阈值守卫（Wave 2 阻断 1）：
 * 容器宽 134px（480 窄窗侧栏展开）必须切到换行布局；480px（侧栏收起）保持单行。
 * 单行宽度 = 208（padding4 + anchor60 + gap4 + 3 按钮 140），右间隙 4，媒体最小 160。
 */
import { describe, expect, it } from "vitest";
import {
  MIN_SINGLE_ROW_MEDIA_WIDTH,
  shouldUseNarrowLayout,
} from "../src/layout";

describe("shouldUseNarrowLayout", () => {
  it("134px 阅读列切到换行布局", () => {
    expect(shouldUseNarrowLayout(134, 208, 4)).toBe(true);
  });

  it("480px 侧栏收起后保持单行布局", () => {
    expect(shouldUseNarrowLayout(480, 208, 4)).toBe(false);
  });

  it("阈值 208 + 4 + 160 = 372：371 换行、372 单行", () => {
    expect(shouldUseNarrowLayout(371, 208, 4)).toBe(true);
    expect(shouldUseNarrowLayout(372, 208, 4)).toBe(false);
    expect(MIN_SINGLE_ROW_MEDIA_WIDTH).toBe(160);
  });

  it("未测量到宽度（0 / NaN）不贸然切换", () => {
    expect(shouldUseNarrowLayout(0, 208, 4)).toBe(false);
    expect(shouldUseNarrowLayout(Number.NaN, 208, 4)).toBe(false);
  });
});
