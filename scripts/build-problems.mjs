import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import TurndownService from "turndown";

const PROJECT_ROOT = path.resolve(import.meta.dirname, "..");
const LEETCODE_ROOT = process.platform === "win32"
  ? "C:\\Users\\Yak\\Desktop\\File\\LeetCode"
  : "/mnt/c/Users/Yak/Desktop/File/LeetCode";
const CORE_DIR = path.join(LEETCODE_ROOT, "Core");
const PLAIN_IO_DIR = path.join(LEETCODE_ROOT, "ACM-PlainIO");
const GENERATED_DIR = path.join(PROJECT_ROOT, "generated");
const OUTPUT_PATH = path.join(PROJECT_ROOT, "src", "data", "problems.json");
const GRAPHQL_URL = "https://leetcode.cn/graphql/";

const studyPlanQuery = `
  query studyPlanV2Detail($slug: String!) {
    studyPlanV2Detail(planSlug: $slug) {
      name
      planSubGroups {
        name
        questions {
          questionFrontendId
          title
          titleSlug
          difficulty
        }
      }
    }
  }
`;

const questionQuery = `
  query questionData($titleSlug: String!) {
    question(titleSlug: $titleSlug) {
      questionFrontendId
      title
      translatedTitle
      translatedContent
      difficulty
    }
  }
`;

async function graphql(query, variables) {
  const response = await fetch(GRAPHQL_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) {
    throw new Error(`LeetCode GraphQL HTTP ${response.status}`);
  }
  const payload = await response.json();
  if (payload.errors?.length) {
    throw new Error(`LeetCode GraphQL: ${payload.errors[0].message}`);
  }
  return payload.data;
}

function parseIoContract(source, fileName) {
  const inputs = [...source.matchAll(/^# 输入：(.+)$/gm)];
  const outputs = [...source.matchAll(/^# 输出：(.+)$/gm)];
  const input = inputs.at(-1)?.[1]?.trim();
  const output = outputs.at(-1)?.[1]?.trim();
  if (!input || !output) {
    throw new Error(`${fileName} 缺少 ACM 输入输出注释`);
  }
  return { inputFormat: input, outputFormat: output };
}

function extractExamples(markdown) {
  const examples = [];
  const normalized = markdown.replace(/\r/g, "");
  const pattern = /\*\*(?:输入|Input)[：:]?\*\*\s*([\s\S]*?)\n+\*\*(?:输出|Output)[：:]?\*\*\s*([\s\S]*?)(?=\n+\*\*(?:解释|示例|提示|进阶)|$)/gi;
  for (const match of normalized.matchAll(pattern)) {
    examples.push({
      input: match[1].trim(),
      output: match[2].trim().split("\n\n")[0].trim(),
    });
  }
  return examples.slice(0, 4);
}

function extractConstraints(markdown) {
  const marker = markdown.search(/(?:提示|Constraints)[：:]/i);
  if (marker < 0) {
    return [];
  }
  const tail = markdown.slice(marker).split(/\n#{1,6}\s|\n\*\*进阶|\n进阶[：:]/)[0];
  return tail
    .split("\n")
    .map((line) => line.replace(/^[-*]\s*/, "").replaceAll("**", "").trim())
    .filter((line) => line && !/^(提示|Constraints)[：:]?$/i.test(line))
    .slice(0, 12);
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: limit }, run));
  return results;
}

const planData = await graphql(studyPlanQuery, { slug: "top-100-liked" });
const groups = planData.studyPlanV2Detail?.planSubGroups ?? [];
const official = groups.flatMap((group) =>
  group.questions.map((question) => ({ ...question, category: group.name })),
);
if (official.length !== 100) {
  throw new Error(`官方 Hot 100 数量异常：${official.length}`);
}

const coreFiles = (await readdir(CORE_DIR))
  .filter((file) => /^\d{3}.*\.py$/u.test(file))
  .sort((a, b) => a.localeCompare(b, "zh-CN"));
const plainFiles = (await readdir(PLAIN_IO_DIR))
  .filter((file) => /^\d{3}.*\.py$/u.test(file))
  .sort((a, b) => a.localeCompare(b, "zh-CN"));
if (coreFiles.length !== 100 || plainFiles.length !== 100) {
  throw new Error(`本地题库数量异常：Core=${coreFiles.length}, PlainIO=${plainFiles.length}`);
}

const shardNames = [
  "problems-001-034.json",
  "problems-035-067.json",
  "problems-068-100.json",
];
const shards = await Promise.all(
  shardNames.map(async (name) =>
    JSON.parse(await readFile(path.join(GENERATED_DIR, name), "utf8")),
  ),
);
const caseMap = new Map(shards.flat().map((entry) => [entry.order, entry]));
if (caseMap.size !== 100) {
  throw new Error(`生成测试题目数量异常：${caseMap.size}`);
}

const turndown = new TurndownService({
  bulletListMarker: "-",
  codeBlockStyle: "fenced",
  emDelimiter: "_",
  strongDelimiter: "**",
});
turndown.addRule("removeImages", {
  filter: "img",
  replacement: () => "",
});

const details = await mapLimit(official, 6, async (question) => {
  const data = await graphql(questionQuery, { titleSlug: question.titleSlug });
  if (!data.question?.translatedContent) {
    throw new Error(`${question.titleSlug} 缺少中文题面`);
  }
  return data.question;
});

const problems = [];
for (let index = 0; index < official.length; index += 1) {
  const order = index + 1;
  const summary = official[index];
  const detail = details[index];
  const coreFile = coreFiles[index];
  const plainFile = plainFiles[index];
  const prefix = String(order).padStart(3, "0");
  if (!coreFile.startsWith(prefix) || !plainFile.startsWith(prefix)) {
    throw new Error(`第 ${prefix} 题本地文件排序异常`);
  }
  const plainSource = await readFile(path.join(PLAIN_IO_DIR, plainFile), "utf8");
  const io = parseIoContract(plainSource, plainFile);
  const statementMarkdown = turndown
    .turndown(detail.translatedContent)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const title = detail.translatedTitle || coreFile.replace(/^\d{3}/u, "").replace(/\.py$/u, "");
  const cases = caseMap.get(order)?.testCases;
  if (!Array.isArray(cases) || cases.length !== 5) {
    throw new Error(`${prefix} 测试数量不是 5`);
  }
  problems.push({
    order,
    leetcodeId: Number(summary.questionFrontendId),
    slug: summary.titleSlug,
    title,
    titleEn: summary.title,
    difficulty: summary.difficulty.toLowerCase(),
    category: summary.category,
    sourceUrl: `https://leetcode.cn/problems/${summary.titleSlug}/`,
    statementMarkdown,
    constraints: extractConstraints(statementMarkdown),
    inputFormat: io.inputFormat,
    outputFormat: io.outputFormat,
    examples: extractExamples(statementMarkdown),
    testCases: cases,
  });
}

await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
await writeFile(OUTPUT_PATH, `${JSON.stringify(problems, null, 2)}\n`, "utf8");
console.log(`已生成 ${problems.length} 道题、${problems.length * 5} 组测试：${OUTPUT_PATH}`);
