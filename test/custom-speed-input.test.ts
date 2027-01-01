/**
 * 自定义倍速列表的输入分析纯函数守卫。
 * 必须一次收集全部非法行，设置页才能把每一处都内联报出来。
 */
import { describe, expect, it } from "vitest";
import { analyzeCustomSpeedsInput } from "../src/speed";

describe("analyzeCustomSpeedsInput", () => {
  it("合法列表没有非法行且 validCount 正确", () => {
    expect(analyzeCustomSpeedsInput("0.5\n1\n2.5")).toEqual({
      invalidLines: [],
      validCount: 3,
    });
  });

  it("收集全部非法行与 1 起始行号", () => {
    expect(analyzeCustomSpeedsInput("1\nabc\n3\n9")).toEqual({
      invalidLines: [
        { line: 2, value: "abc" },
        { line: 4, value: "9" },
      ],
      validCount: 2,
    });
  });

  it("空输入或没有有效行时 validCount 为 0", () => {
    expect(analyzeCustomSpeedsInput("")).toEqual({
      invalidLines: [],
      validCount: 0,
    });
    expect(analyzeCustomSpeedsInput("  \n\n")).toEqual({
      invalidLines: [],
      validCount: 0,
    });
  });
});
