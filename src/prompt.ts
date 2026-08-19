import type { ExecutionResult, Problem, ReviewSession } from "./types";
import { formatProblemConstraints, getProblemDescriptionMarkdown } from "./problemContent";

export interface OpenAIMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

const SYSTEM_PROMPT = `你是一名算法代码评审员。请使用简明中文评审用户提交的 Python ACM 标准输入输出程序。
本地样例数量有限，运行结果只是证据，不代表完整判题。请直接分析代码，不要声称你实际运行了未提供的测试，也不要复述题目、代码或运行记录。

判题契约：
- 用户提交的是从标准输入读取、向标准输出写出的完整 ACM 程序，不是 LeetCode 的函数或 class Solution。
- 只能按消息中标为“唯一判题标准”的 ACM 输入格式、ACM 输出格式和本地运行输入评审。不得要求 LeetCode 函数签名、对象参数、JSON 数组输入或返回值。
- 题目来源只用于描述算法目标；若原题习惯与 ACM 契约不同，始终以 ACM 契约为准。
- 数学公式使用 $...$ 或 $$...$$ 分隔，避免使用其他公式分隔符。

首次评审规则：
- 先明确给出“正确”或“错误”的结论。
- 若解法正确：最多列 3 个关键正确性依据，再用 1 行说明时间、空间复杂度；到此结束。不要主动给替代解法、优化建议、额外示例或教学展开。
- 若解法有错：找出代码中的全部独立问题，不要只报告第一个。每个问题用一个短条目说明代码位置或触发条件、根因、实际后果；仅在有助于说明时给最小反例，并只给必要的修正方向。最后用 1 行说明复杂度；不要重复表达同一问题。

追问规则：只回答用户本次明确追问的内容，不延伸到相关但未询问的话题。通常控制在 3 至 5 句话或等量短条目内；只有为了完整回答当前问题才可略微增加。所有回复始终保持简明扼要。`;

function formatExecutions(results: ExecutionResult[]): string {
  return results
    .map((result, index) => {
      const status = result.launchError
        ? `启动失败：${result.launchError}`
        : result.timedOut
          ? "超时"
          : result.outputLimitExceeded
            ? "输出超过限制"
            : `退出码 ${result.exitCode}`;
      return `### 样例 ${index + 1} (${result.testCaseId})
- 状态：${status}
- 耗时：${result.durationMs} ms

输入：
\`\`\`text
${result.input}\`\`\`

期望输出：
\`\`\`text
${result.expectedOutput}\`\`\`

实际输出：
\`\`\`text
${result.actualOutput}\`\`\`

stderr：
\`\`\`text
${result.stderr}\`\`\``;
    })
    .join("\n\n");
}

export function buildInitialReviewPrompt(problem: Problem, code: string, results: ExecutionResult[]): string {
  return `请按系统消息中的首次评审规则审查下面的解法。正确时只简述关键正确点；错误时完整列出所有独立问题，但逐项保持精炼。

# 题目
${problem.title}（LeetCode ${problem.leetcodeId}）

${getProblemDescriptionMarkdown(problem.statementMarkdown)}

## 唯一判题标准：ACM 输入格式
${problem.inputFormat}

## 唯一判题标准：ACM 输出格式
${problem.outputFormat}

程序必须直接读取上述标准输入并打印上述标准输出。不要按力扣网页中的 JSON 示例、函数参数或返回值形式评判。

## 数据约束
${formatProblemConstraints(problem)}

# 用户代码
\`\`\`python
${code}
\`\`\`

# 本地运行记录
${formatExecutions(results)}`;
}

export function buildChatMessages(problem: Problem, session: ReviewSession): OpenAIMessage[] {
  const messages: OpenAIMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: buildInitialReviewPrompt(problem, session.codeSnapshot, session.executionResults),
    },
  ];
  for (const message of session.messages) {
    if (message.status === "streaming") {
      continue;
    }
    messages.push({ role: message.role, content: message.content });
  }
  return messages;
}
