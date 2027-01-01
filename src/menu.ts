/**
 * 倍速菜单的布局与键盘导航纯逻辑。
 *
 * 本文件**不 import obsidian、不碰 DOM**，因此可以在 node 环境直接做单测。
 * 这里锁住两条 Wave 2 的硬约束：
 *
 * 1. **菜单绝不盖住自己的触发器**：菜单只能在 anchor 的上方或下方展开；
 *    空间不足时在所选一侧内部滚动，不跨过 anchor 做视口钳位。
 * 2. **三列网格的二维方向键导航**：上下跳三格，左右跳一格，不跨行。
 */

/** 菜单列数：三列网格把 15 个默认倍速压到 5 行（约 252px 高）。 */
export const MENU_COLUMNS = 3;

/** 菜单与视口边缘的最小距离（px） */
export const MENU_VIEWPORT_MARGIN = 8;

/** 菜单与 anchor 之间的间隙（px） */
export const MENU_ANCHOR_GAP = 4;

export interface MenuAnchorRect {
  top: number;
  bottom: number;
  left: number;
}

export interface MenuSize {
  width: number;
  height: number;
}

export interface MenuViewport {
  width: number;
  height: number;
}

export interface MenuPlacement {
  top: number;
  left: number;
  maxHeight: number;
  placement: "below" | "above";
}

/**
 * 计算菜单的 fixed 定位与最大高度。
 *
 * 策略：
 * - 下方放得下 → 放下方；
 * - 否则上方放得下 → 放上方；
 * - 上下都放不下 → 选空间更大的一侧，在该侧内部滚动；
 * - **任何情况下菜单都不跨越 anchor 的上下边界**，因此不会盖住触发器。
 */
export function computeMenuPlacement(
  anchor: MenuAnchorRect,
  menu: MenuSize,
  viewport: MenuViewport,
  margin: number = MENU_VIEWPORT_MARGIN,
  gap: number = MENU_ANCHOR_GAP
): MenuPlacement {
  const belowTop = anchor.bottom + gap;
  const belowSpace = Math.max(0, viewport.height - margin - belowTop);
  const aboveBottom = anchor.top - gap;
  const aboveSpace = Math.max(0, aboveBottom - margin);

  let placement: "below" | "above";
  if (menu.height <= belowSpace) {
    placement = "below";
  } else if (menu.height <= aboveSpace) {
    placement = "above";
  } else {
    placement = belowSpace >= aboveSpace ? "below" : "above";
  }

  const available = placement === "below" ? belowSpace : aboveSpace;
  const maxHeight = Math.max(0, Math.floor(available));
  const visibleHeight = Math.min(menu.height, maxHeight);
  const top =
    placement === "below" ? belowTop : aboveBottom - visibleHeight;

  let left = anchor.left;
  if (left + menu.width > viewport.width - margin) {
    left = viewport.width - margin - menu.width;
  }
  if (left < margin) left = margin;

  return {
    top: Math.max(margin, Math.round(top)),
    left: Math.round(left),
    maxHeight,
    placement,
  };
}

export type MenuNavigationKey =
  | "ArrowLeft"
  | "ArrowRight"
  | "ArrowUp"
  | "ArrowDown"
  | "Home"
  | "End";

/**
 * 三列网格里的方向键目标索引。
 *
 * 不跨行、不环绕；到达边界时返回原索引（焦点留在原地）。
 * `current` 为 -1 时落到第一项。
 */
export function moveMenuIndex(
  current: number,
  key: MenuNavigationKey,
  count: number,
  columns: number = MENU_COLUMNS
): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) {
    return key === "End" ? count - 1 : 0;
  }
  const base = current;

  switch (key) {
    case "Home":
      return 0;
    case "End":
      return count - 1;
    case "ArrowLeft":
      if (base % columns === 0) return base;
      return base - 1;
    case "ArrowRight": {
      if (base % columns === columns - 1) return base;
      return base + 1 < count ? base + 1 : base;
    }
    case "ArrowUp": {
      const next = base - columns;
      return next >= 0 ? next : base;
    }
    case "ArrowDown": {
      const next = base + columns;
      return next < count ? next : base;
    }
  }
}
