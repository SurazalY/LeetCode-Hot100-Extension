import { readFile } from "node:fs/promises";
import path from "node:path";

const dataPath = path.resolve("src/data/problems.json");
const problems = JSON.parse(await readFile(dataPath, "utf8"));

if (!Array.isArray(problems) || problems.length !== 100) {
  throw new Error(`题目数量必须为 100，实际为 ${problems.length}`);
}

const seenOrders = new Set();
const seenSlugs = new Set();
const seenCaseIds = new Set();
let caseCount = 0;
for (const problem of problems) {
  const required = [
    "order",
    "leetcodeId",
    "slug",
    "title",
    "difficulty",
    "category",
    "sourceUrl",
    "statementMarkdown",
    "inputFormat",
    "outputFormat",
  ];
  for (const field of required) {
    if (problem[field] === undefined || problem[field] === "") {
      throw new Error(`${problem.order ?? "?"} 缺少字段 ${field}`);
    }
  }
  for (const [field, value] of [["inputFormat", problem.inputFormat], ["outputFormat", problem.outputFormat]]) {
    if (/\w+\s*=|^\s*[\[{]/u.test(value)) {
      throw new Error(`${problem.order} ${field} 仍是力扣/JSON 示例值：${value}`);
    }
  }
  if (seenOrders.has(problem.order) || seenSlugs.has(problem.slug)) {
    throw new Error(`题目重复：${problem.order}/${problem.slug}`);
  }
  seenOrders.add(problem.order);
  seenSlugs.add(problem.slug);
  if (!Array.isArray(problem.testCases) || problem.testCases.length !== 5) {
    throw new Error(`${problem.order} 测试数量必须为 5`);
  }
  if (!Array.isArray(problem.examples) || problem.examples.length === 0) {
    throw new Error(`${problem.order} 未提取到原题示例`);
  }
  const normal = problem.testCases.filter((item) => item.kind === "normal").length;
  const edge = problem.testCases.filter((item) => item.kind === "edge").length;
  if (normal !== 3 || edge !== 2) {
    throw new Error(`${problem.order} 测试分类异常 normal=${normal}, edge=${edge}`);
  }
  for (const testCase of problem.testCases) {
    if (
      !testCase.id
      || !testCase.rationale?.trim()
      || !testCase.input.endsWith("\n")
      || !testCase.expectedOutput.endsWith("\n")
    ) {
      throw new Error(`${problem.order}/${testCase.id ?? "?"} 测试格式异常`);
    }
    if (seenCaseIds.has(testCase.id)) {
      throw new Error(`测试 ID 重复：${testCase.id}`);
    }
    seenCaseIds.add(testCase.id);
  }
  caseCount += problem.testCases.length;
}

console.log(`数据校验通过：${problems.length} 道题，${caseCount} 组测试。`);
