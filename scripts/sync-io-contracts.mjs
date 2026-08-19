import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "..");
const dataPath = path.join(projectRoot, "src", "data", "problems.json");
const plainIoDir = process.platform === "win32"
  ? "C:\\Users\\Yak\\Desktop\\File\\LeetCode\\ACM-PlainIO"
  : "/mnt/c/Users/Yak/Desktop/File/LeetCode/ACM-PlainIO";

function getLastContract(source, label, fileName) {
  const matches = [...source.matchAll(new RegExp(`^# ${label}：(.+)$`, "gm"))];
  const value = matches.at(-1)?.[1]?.trim();
  if (!value) {
    throw new Error(`${fileName} 缺少最终 ACM ${label}注释`);
  }
  return value;
}

const problems = JSON.parse(await readFile(dataPath, "utf8"));
const files = (await readdir(plainIoDir))
  .filter((file) => /^\d{3}.*\.py$/u.test(file))
  .sort((left, right) => left.localeCompare(right, "zh-CN"));

if (problems.length !== 100 || files.length !== 100) {
  throw new Error(`题库与参考程序必须各有 100 题，题库=${problems.length}, 参考程序=${files.length}`);
}

for (const problem of problems) {
  const fileName = files[problem.order - 1];
  const prefix = String(problem.order).padStart(3, "0");
  if (!fileName?.startsWith(prefix)) {
    throw new Error(`第 ${prefix} 题参考程序排序异常`);
  }
  const source = await readFile(path.join(plainIoDir, fileName), "utf8");
  problem.inputFormat = getLastContract(source, "输入", fileName);
  problem.outputFormat = getLastContract(source, "输出", fileName);
}

await writeFile(dataPath, `${JSON.stringify(problems, null, 2)}\n`, "utf8");
console.log("已从 100 个 ACM-PlainIO 参考程序同步最终输入输出契约。");
