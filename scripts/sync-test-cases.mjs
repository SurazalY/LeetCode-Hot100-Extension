import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "..");
const dataPath = path.join(projectRoot, "src", "data", "problems.json");
const shardNames = [
  "problems-001-034.json",
  "problems-035-067.json",
  "problems-068-100.json",
];

const problems = JSON.parse(await readFile(dataPath, "utf8"));
const shards = await Promise.all(
  shardNames.map(async (name) =>
    JSON.parse(await readFile(path.join(projectRoot, "generated", name), "utf8")),
  ),
);
const entries = shards.flat();
const casesByOrder = new Map(entries.map((entry) => [entry.order, entry.testCases]));

if (entries.length !== 100 || casesByOrder.size !== 100) {
  throw new Error(`测试分片必须恰好覆盖 100 道题，实际 entries=${entries.length}, unique=${casesByOrder.size}`);
}

for (const problem of problems) {
  const testCases = casesByOrder.get(problem.order);
  if (!Array.isArray(testCases)) {
    throw new Error(`测试分片缺少第 ${problem.order} 题`);
  }
  problem.testCases = testCases;
  casesByOrder.delete(problem.order);
}

if (problems.length !== 100 || casesByOrder.size !== 0) {
  throw new Error(`题库与测试分片序号不一致，题库=${problems.length}, unmatched=${casesByOrder.size}`);
}

await writeFile(dataPath, `${JSON.stringify(problems, null, 2)}\n`, "utf8");
console.log("已从 3 个分片同步 100 道题、500 组测试。");
