/**
 * 自定义倍速列表的校验纯函数守卫。
 * 设置页 textarea 的 validate 直接调用它，非法行不再被静默丢弃。
 */
import { describe, expect, it } from "vitest";
import { findCustomSpeedsError } from "../src/speed";

describe("findCustomSpeedsError", () => {
  it("合法列表返回 null", () => {
    expect(findCustomSpeedsError("0.5\n1\n2.5")).toBeNull();
  });

  it("指出第一条非法行与行号（1 起始）", () => {
    expect(findCustomSpeedsError("1\nabc\n3")).toEqual({
      kind: "invalid",
      line: 2,
      value: "abc",
    });
    expect(findCustomSpeedsError("1\n\n9")).toEqual({
      kind: "invalid",
      line: 3,
      value: "9",
    });
  });

  it("空输入或没有有效行时提示 empty", () => {
    expect(findCustomSpeedsError("")).toEqual({ kind: "empty" });
    expect(findCustomSpeedsError("  \n\n")).toEqual({ kind: "empty" });
  });
});
