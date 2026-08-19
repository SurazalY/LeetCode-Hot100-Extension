import { describe, expect, it } from "vitest";
import { getProblemDescriptionMarkdown } from "../../src/problemContent";

describe("getProblemDescriptionMarkdown", () => {
  it("removes LeetCode examples from the ACM-facing statement", () => {
    const statement = "题目 **目标**。\n\n**示例 1：**\n\n**输入：**nums = [1,2]\n**输出：**3\n\n**提示：**\n- n >= 1";
    expect(getProblemDescriptionMarkdown(statement)).toBe("题目 **目标**。");
  });

  it("keeps statements without an example section", () => {
    expect(getProblemDescriptionMarkdown("只有题意。\n\n- 条件")).toBe("只有题意。\n\n- 条件");
  });
});
