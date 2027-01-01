/**
 * 倍速菜单的布局与三列网格键盘导航守卫（Wave 2 阻断项）。
 *
 * 核心约束：
 * 1. 菜单绝不盖住自己的触发器（只能在 anchor 下方或上方展开，空间不足时在所选一侧滚动）。
 * 2. 三列网格：上下跳 3 格、左右跳 1 格、不跨行、不环绕。
 */
import { describe, expect, it } from "vitest";
import {
  MENU_COLUMNS,
  computeMenuPlacement,
  moveMenuIndex,
} from "../src/menu";

const viewport = { width: 1000, height: 900 };

describe("computeMenuPlacement", () => {
  it("下方放得下时放在 anchor 下方", () => {
    const anchor = { top: 271, bottom: 315, left: 100 };
    const menu = { width: 240, height: 252 };
    const p = computeMenuPlacement(anchor, menu, viewport);
    expect(p.placement).toBe("below");
    expect(p.top).toBe(319);
    expect(p.top).toBeGreaterThanOrEqual(anchor.bottom);
    expect(p.maxHeight).toBeGreaterThanOrEqual(menu.height);
  });

  it("下方放不下而上方放得下时放在上方，且不盖住 anchor", () => {
    const anchor = { top: 700, bottom: 744, left: 100 };
    const menu = { width: 240, height: 252 };
    const p = computeMenuPlacement(anchor, menu, viewport);
    expect(p.placement).toBe("above");
    expect(p.top + menu.height).toBeLessThanOrEqual(anchor.top);
    expect(p.maxHeight).toBeGreaterThanOrEqual(menu.height);
  });

  it("上下都放不下时在空间更大的一侧滚动，绝不跨过 anchor", () => {
    const anchor = { top: 400, bottom: 444, left: 100 };
    const menu = { width: 240, height: 600 };
    const p = computeMenuPlacement(anchor, menu, viewport);
    if (p.placement === "below") {
      expect(p.top).toBeGreaterThanOrEqual(anchor.bottom);
      expect(p.top + p.maxHeight).toBeLessThanOrEqual(viewport.height - 8);
    } else {
      expect(p.top + p.maxHeight).toBeLessThanOrEqual(anchor.top);
      expect(p.top).toBeGreaterThanOrEqual(8);
    }
    expect(p.maxHeight).toBeLessThan(menu.height);
  });

  it("anchor 靠右时把菜单左缘钳回视口内", () => {
    const anchor = { top: 271, bottom: 315, left: 980 };
    const menu = { width: 240, height: 252 };
    const p = computeMenuPlacement(anchor, menu, viewport);
    expect(p.left + menu.width).toBeLessThanOrEqual(viewport.width - 8);
    expect(p.left).toBeGreaterThanOrEqual(8);
  });

  it("anchor 靠左时左缘不小于视口边距", () => {
    const anchor = { top: 100, bottom: 144, left: -20 };
    const menu = { width: 240, height: 252 };
    const p = computeMenuPlacement(anchor, menu, viewport);
    expect(p.left).toBe(8);
  });
});

describe("moveMenuIndex（三列网格）", () => {
  it("默认是三列", () => {
    expect(MENU_COLUMNS).toBe(3);
  });

  it("上下跳三格，越界时留在原地", () => {
    expect(moveMenuIndex(0, "ArrowDown", 15)).toBe(3);
    expect(moveMenuIndex(3, "ArrowDown", 15)).toBe(6);
    expect(moveMenuIndex(14, "ArrowDown", 15)).toBe(14);
    expect(moveMenuIndex(3, "ArrowUp", 15)).toBe(0);
    expect(moveMenuIndex(1, "ArrowUp", 15)).toBe(1);
  });

  it("左右跳一格，不跨行", () => {
    expect(moveMenuIndex(0, "ArrowRight", 15)).toBe(1);
    expect(moveMenuIndex(2, "ArrowRight", 15)).toBe(2);
    expect(moveMenuIndex(3, "ArrowLeft", 15)).toBe(3);
    expect(moveMenuIndex(4, "ArrowLeft", 15)).toBe(3);
    // 最后一行只有 2 格（索引 12、13）时在 13 上按右键不越界
    expect(moveMenuIndex(13, "ArrowRight", 14)).toBe(13);
  });

  it("Home / End 跳到首尾", () => {
    expect(moveMenuIndex(7, "Home", 15)).toBe(0);
    expect(moveMenuIndex(7, "End", 15)).toBe(14);
  });

  it("空列表返回 -1；current=-1 落到第一项", () => {
    expect(moveMenuIndex(0, "ArrowDown", 0)).toBe(-1);
    expect(moveMenuIndex(-1, "ArrowRight", 15)).toBe(0);
    expect(moveMenuIndex(-1, "Home", 15)).toBe(0);
  });
});
