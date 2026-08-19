import { describe, expect, it } from "vitest";
import problems from "../../src/data/problems.json";

describe("Hot 100 data", () => {
  it("contains 100 complete, unique problems", () => {
    expect(problems).toHaveLength(100);
    expect(new Set(problems.map((problem) => problem.order)).size).toBe(100);
    expect(new Set(problems.map((problem) => problem.slug)).size).toBe(100);
    for (const problem of problems) {
      expect(problem.statementMarkdown.length).toBeGreaterThan(30);
      expect(problem.inputFormat).not.toBe("");
      expect(problem.outputFormat).not.toBe("");
      expect(problem.inputFormat).not.toMatch(/\w+\s*=|^\s*[\[{]/u);
      expect(problem.outputFormat).not.toMatch(/\w+\s*=|^\s*[\[{]/u);
      expect(problem.examples.length).toBeGreaterThan(0);
    }
  });

  it("contains exactly three normal and two edge cases per problem", () => {
    for (const problem of problems) {
      expect(problem.testCases).toHaveLength(5);
      expect(problem.testCases.filter((item) => item.kind === "normal")).toHaveLength(3);
      expect(problem.testCases.filter((item) => item.kind === "edge")).toHaveLength(2);
      for (const testCase of problem.testCases) {
        expect(testCase.input.endsWith("\n")).toBe(true);
        expect(testCase.expectedOutput.endsWith("\n")).toBe(true);
      }
    }
  });
});
