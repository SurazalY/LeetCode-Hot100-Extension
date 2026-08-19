import type { Problem } from "./types";

function normalizeHeading(line: string): string {
  return line
    .replace(/^#{1,6}\s+/u, "")
    .replaceAll("**", "")
    .replaceAll("__", "")
    .trim();
}

function isExampleHeading(line: string): boolean {
  return /^(?:示例|examples?)(?:\s*\d+)?\s*[：:]?$/iu.test(normalizeHeading(line));
}

export function getProblemDescriptionMarkdown(statementMarkdown: string): string {
  const normalized = statementMarkdown.replaceAll("\r\n", "\n").trim();
  const lines = normalized.split("\n");
  const exampleIndex = lines.findIndex(isExampleHeading);
  return (exampleIndex >= 0 ? lines.slice(0, exampleIndex) : lines).join("\n").trim();
}

export function formatProblemConstraints(problem: Problem): string {
  if (!problem.constraints.length) {
    return "未提供额外约束。";
  }
  return problem.constraints.map((constraint) => `- ${constraint}`).join("\n");
}
