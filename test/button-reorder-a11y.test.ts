/**
 * 按钮排序的键盘 / 触摸可达性守卫（A-3）。
 *
 * 拖拽（HTML5 dragstart/drop）键盘与触摸都触发不了。
 * 每一行必须有两个可聚焦的排序按钮：上移 / 下移，带无障碍名称，
 * 到边界时 disabled，点击后顺序真的改变并持久化。
 */
import { describe, it, expect } from "vitest";
import { MediaSpeedEnhancerSettingTab, DEFAULT_SETTINGS } from "../settings";
import { t } from "../i18n";
import type MediaSpeedEnhancerPlugin from "../main";
import { FakeSetting } from "./helpers/setting-dom";

function renderList(overrides: Record<string, unknown> = {}) {
  const settings = Object.assign(
    {},
    DEFAULT_SETTINGS,
    {
      customSpeeds: [...DEFAULT_SETTINGS.customSpeeds],
      enabledButtons: { ...DEFAULT_SETTINGS.enabledButtons },
      buttonOrder: [...DEFAULT_SETTINGS.buttonOrder],
    },
    overrides
  );
  const saved: unknown[] = [];
  const plugin = {
    settings,
    async saveSettings() {
      saved.push(JSON.stringify(settings));
    },
    async refreshAllToolbars() {
      /* noop */
    },
  } as unknown as MediaSpeedEnhancerPlugin;
  const tab = new MediaSpeedEnhancerSettingTab({} as never, plugin);

  const groups = tab.getSettingDefinitions() as unknown as Array<{
    items: Array<{ name?: string; render?: (s: unknown) => void }>;
  }>;
  let render: ((s: unknown) => void) | undefined;
  for (const group of groups) {
    for (const item of group.items) {
      if (item.name === t("headingButtonList")) render = item.render;
    }
  }
  expect(render).toBeTruthy();
  const setting = new FakeSetting();
  render!(setting);
  return { setting, settings, saved };
}

describe("按钮排序 / 键盘与触摸可达", () => {
  it("每一行都有上移、下移按钮，并带无障碍名称", () => {
    const { setting } = renderList();
    const ups = setting.controlEl.querySelectorAll(".mse-order-up");
    const downs = setting.controlEl.querySelectorAll(".mse-order-down");
    expect(ups.length).toBe(DEFAULT_SETTINGS.buttonOrder.length);
    expect(downs.length).toBe(DEFAULT_SETTINGS.buttonOrder.length);
    for (const btn of [...ups, ...downs]) {
      const label = btn.getAttribute("aria-label") ?? "";
      expect(label.length).toBeGreaterThan(0);
    }
    for (const btn of [...ups, ...downs]) {
      expect(btn.getAttribute("type")).toBe("button");
    }
  });

  it("排序与拖拽图标使用 lucide（setIcon），不是文本字符", () => {
    const { setting } = renderList();
    const handles = setting.controlEl.querySelectorAll(".mse-button-order-handle");
    const ups = setting.controlEl.querySelectorAll(".mse-order-up");
    const downs = setting.controlEl.querySelectorAll(".mse-order-down");
    expect(handles.length).toBe(DEFAULT_SETTINGS.buttonOrder.length);
    for (const h of handles) {
      expect(h.getAttribute("data-icon")).toBe("grip-vertical");
      expect(h.text).toBe("");
    }
    for (const b of ups) expect(b.getAttribute("data-icon")).toBe("chevron-up");
    for (const b of downs) expect(b.getAttribute("data-icon")).toBe("chevron-down");
  });

  it("复选框有 44px 触控包装区，且整行文字 label 关联同一个复选框", () => {
    const { setting } = renderList();
    const hits = setting.controlEl.querySelectorAll(".mse-button-order-toggle-hit");
    const toggles = setting.controlEl.querySelectorAll(".mse-button-order-toggle");
    const copies = setting.controlEl.querySelectorAll(".mse-button-order-copy");
    expect(hits.length).toBe(DEFAULT_SETTINGS.buttonOrder.length);
    expect(copies.length).toBe(DEFAULT_SETTINGS.buttonOrder.length);
    for (let i = 0; i < toggles.length; i++) {
      const id = toggles[i].getAttribute("id");
      expect(id).toBeTruthy();
      expect(copies[i].getAttribute("for")).toBe(id);
    }
  });

  it("到边界时对应方向按钮 disabled", () => {
    const { setting } = renderList();
    const ups = setting.controlEl.querySelectorAll(".mse-order-up");
    const downs = setting.controlEl.querySelectorAll(".mse-order-down");
    expect(ups[0].disabled).toBe(true);
    expect(ups[ups.length - 1].disabled).toBe(false);
    expect(downs[0].disabled).toBe(false);
    expect(downs[downs.length - 1].disabled).toBe(true);
  });

  it("点击下移会交换顺序、持久化并刷新禁用态", async () => {
    const { setting, settings, saved } = renderList();
    const downs = setting.controlEl.querySelectorAll(".mse-order-down");
    downs[0].trigger("click");
    await new Promise((resolve) => setTimeout(resolve, 0));

    const order = (settings as { buttonOrder: string[] }).buttonOrder;
    expect(order.slice(0, 2)).toEqual(["skipForward", "skipBack"]);
    expect(saved.length).toBeGreaterThan(0);

    const ups = setting.controlEl.querySelectorAll(".mse-order-up");
    const downsAfter = setting.controlEl.querySelectorAll(".mse-order-down");
    // 原第一行现在是第二行：上移可用、下移仍可用
    expect(ups[1].disabled).toBe(false);
    // 原第二行现在是第一行：上移禁用
    expect(ups[0].disabled).toBe(true);
    expect(downsAfter[0].disabled).toBe(false);
  });

  it("点击上移把第二项移到第一位", async () => {
    const { setting, settings } = renderList();
    const ups = setting.controlEl.querySelectorAll(".mse-order-up");
    ups[1].trigger("click");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const order = (settings as { buttonOrder: string[] }).buttonOrder;
    expect(order.slice(0, 2)).toEqual(["skipForward", "skipBack"]);
  });
});
