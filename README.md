# Hot 100 AI 练习

面向 VS Code 桌面版及其兼容 IDE 的本地练习扩展。它在独立侧边栏中提供 LeetCode Hot 100 中文题面、ACM 输入输出约定、每题 5 组本地样例，以及基于 OpenAI 兼容接口的流式 AI 评审和连续追问。

## 使用方式

1. 打开一个本地工作区，确保其中恰好有一个 `.py` 文件。
2. 从 Activity Bar 打开“Hot 100 AI”，选择题目。
3. 按侧边栏给出的 ACM 标准输入输出格式编写程序。
4. 点击“运行样例”只查看本地执行记录；插件不会自行做语义判题，也不会调用 AI。
5. 点击“AI 评审”时，插件会重新读取当前代码、重新运行 5 组样例，并把本次不可变快照交给模型。
6. 在评审下方继续追问；追问始终绑定该次评审的代码和运行结果，并只回答本次提出的问题。代码修改后请重新发起评审。

首次评审默认保持精炼：正确解法只说明关键正确性依据和复杂度；错误解法会列出全部独立问题，但每项只保留必要的原因、后果和修正方向。

题目详情只展示核心题意、ACM 输入输出契约和已验证的 ACM 样例，不使用力扣函数签名或 JSON 示例作为作答标准。AI 评审同样只按这套 ACM 契约和本地运行记录判断。题面及 AI 回复支持 Markdown，AI 回复中的 `$...$`、`$$...$$`、`\\(...\\)` 和 `\\[...\\]` 公式会使用 KaTeX 渲染。

## 设置

侧边栏右上角齿轮提供以下 IDE 全局设置：

- API Key：OpenAI 兼容服务的 Bearer Key。
- Base URL：包含版本前缀的 API 根地址，例如 `https://api.example.com/v1`。
- 模型 ID：可通过 `GET /models` 加载，也可直接填写。
- Python 命令：默认 `python`，也可填写 `python3`、`py` 或解释器绝对路径。

评审使用 `POST {baseUrl}/chat/completions` 和 SSE 流式响应。插件不会猜测其他接口路径，也不会在流式失败时静默改用非流式请求。

API Key 按项目约定以明文保存在本机 IDE 全局状态中，不写入工作区，也没有额外加密。请只在可信的本机用户环境中使用。

## 执行边界

- 仅支持桌面 Extension Host 和本地 `file:` 工作区，不支持 vscode.dev 或 github.dev。
- 每个样例使用独立 Python 进程，超时 5 秒，stdout/stderr 各限制 256 KB。
- 插件会执行用户主动提交的 Python 文件，不提供沙箱；代码拥有当前用户进程权限。
- 不包含 LeetCode 登录、真实提交、隐藏用例、正式判题或参考答案。

## 开发与验证

```bash
npm install
npm run sync:io-contracts
npm run sync:test-cases
npm run validate:data
npm run typecheck
npm test
npm run test:extension
npm run package
```

题库构建脚本位于 `scripts/build-problems.mjs`，会组合力扣官方题面、本地 ACM 输入输出契约和 `generated/` 中的测试分片。`sync:io-contracts` 始终读取参考程序末尾明确标注的 ACM 契约，避免误取文件开头的力扣网页示例。`scripts/verify-reference-cases.py` 会用本地参考程序重新验证全部 500 组期望输出。
