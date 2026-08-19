import { describe, expect, it } from "vitest";
import { buildChatMessages, buildInitialReviewPrompt } from "../../src/prompt";
import type { Problem, ReviewSession } from "../../src/types";

const problem = {
  order: 1,
  leetcodeId: 1,
  slug: "two-sum",
  title: "两数之和",
  difficulty: "easy",
  category: "哈希",
  sourceUrl: "https://leetcode.cn/problems/two-sum/",
  statementMarkdown: "题面\n\n**示例 1：**\n\n**输入：**nums = [2,7]\n**输出：**[0,1]",
  constraints: [],
  inputFormat: "n nums target",
  outputFormat: "indices",
  examples: [],
  testCases: [],
} satisfies Problem;

const execution = {
  testCaseId: "001-n1",
  input: "2 2 7 9\n",
  expectedOutput: "0 1\n",
  actualOutput: "0 1\n",
  stderr: "",
  exitCode: 0,
  durationMs: 12,
  timedOut: false,
  outputLimitExceeded: false,
};

describe("prompt construction", () => {
  it("includes the frozen code and new execution evidence", () => {
    const prompt = buildInitialReviewPrompt(problem, "print('snapshot')", [execution]);
    expect(prompt).toContain("print('snapshot')");
    expect(prompt).toContain("实际输出");
    expect(prompt).toContain("0 1");
    expect(prompt).toContain("唯一判题标准：ACM 输入格式");
    expect(prompt).toContain("不要按力扣网页中的 JSON 示例");
    expect(prompt).not.toContain("nums = [");
  });

  it("replays completed history and skips an in-progress assistant placeholder", () => {
    const session: ReviewSession = {
      id: "session",
      problemOrder: 1,
      createdAt: new Date().toISOString(),
      model: "demo",
      codeSnapshot: "print('frozen')",
      sourceFile: "answer.py",
      executionResults: [execution],
      messages: [
        { id: "a1", role: "assistant", content: "初次结论", createdAt: "now", status: "complete" },
        { id: "u1", role: "user", content: "继续解释", createdAt: "now", status: "complete" },
        { id: "a2", role: "assistant", content: "", createdAt: "now", status: "streaming" },
      ],
    };
    const messages = buildChatMessages(problem, session);
    expect(messages.map((message) => message.content)).toEqual(expect.arrayContaining(["初次结论", "继续解释"]));
    expect(messages).toHaveLength(4);
    expect(messages[1]?.content).toContain("print('frozen')");
    expect(messages[0]?.content).toContain("最多列 3 个关键正确性依据");
    expect(messages[0]?.content).toContain("全部独立问题");
    expect(messages[0]?.content).toContain("只回答用户本次明确追问的内容");
    expect(messages[0]?.content).toContain("不是 LeetCode 的函数或 class Solution");
  });
});
