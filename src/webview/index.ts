import DOMPurify from "dompurify";
import "katex/dist/katex.min.css";
import { marked } from "marked";
import type { MarkedExtension } from "marked";
import { normalizeAssistantMath } from "../markdown";
import { formatProblemConstraints, getProblemDescriptionMarkdown } from "../problemContent";

const markedKatex = require("marked-katex-extension") as (options: {
  nonStandard: boolean;
  throwOnError: boolean;
}) => MarkedExtension;
import type {
  AppSettings,
  ExecutionResult,
  HostMessage,
  LocalPiStatus,
  Problem,
  ReviewSession,
  WebviewRequest,
} from "../types";

declare function acquireVsCodeApi(): {
  postMessage(message: WebviewRequest): void;
  getState(): unknown;
  setState(state: unknown): void;
};

interface ProblemSummary {
  order: number;
  leetcodeId: number;
  slug: string;
  title: string;
  titleEn?: string;
  difficulty: "easy" | "medium" | "hard";
  category: string;
}

interface ViewState {
  problems: ProblemSummary[];
  selectedProblem: Problem;
  sessions: ReviewSession[];
  selectedSessionId?: string;
  settings: AppSettings;
  localPiStatus?: LocalPiStatus;
  manualResults: ExecutionResult[];
  busy: boolean;
  streaming: boolean;
}

type Page = "list" | "detail" | "settings";

const vscode = acquireVsCodeApi();
const appElement = document.getElementById("app");
if (!(appElement instanceof HTMLElement)) {
  throw new Error("Webview 根节点不存在。");
}
const app: HTMLElement = appElement;

let state: ViewState | undefined;
let page: Page = "list";
let query = "";
let category = "全部";
let errorText = "";
let progressText = "";
let availableModels: string[] = [];
let settingsDraft: AppSettings | undefined;
let restoreSelectedProblemOnListRender = false;

marked.setOptions({ gfm: true, breaks: false });
marked.use(markedKatex({ nonStandard: true, throwOnError: true }));

function post(message: WebviewRequest): void {
  vscode.postMessage(message);
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function markdown(value: string, assistantMessage = false): string {
  const source = assistantMessage ? normalizeAssistantMath(value) : value;
  return DOMPurify.sanitize(String(marked.parse(source || "")), {
    USE_PROFILES: { html: true, mathMl: true },
  });
}

function difficultyLabel(value: ProblemSummary["difficulty"]): string {
  return value === "easy" ? "简单" : value === "medium" ? "中等" : "困难";
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function statusLabel(result: ExecutionResult): string {
  if (result.launchError) {
    return result.launchError;
  }
  if (result.timedOut) {
    return "运行超时";
  }
  if (result.outputLimitExceeded) {
    return "输出超过 256 KB 限制";
  }
  return `执行完成，退出码 ${result.exitCode}`;
}

function renderShell(content: string, title: string, showBack = false): void {
  app.innerHTML = `
    <header class="topbar">
      <button class="icon-button ${showBack ? "" : "is-hidden"}" data-action="back" aria-label="返回题目列表" title="返回题目列表">←</button>
      <div class="brand-block">
        <span class="eyebrow">LEETCODE HOT 100</span>
        <strong>${escapeHtml(title)}</strong>
      </div>
      <button class="icon-button" data-action="settings" aria-label="打开设置" title="设置">⚙</button>
    </header>
    ${errorText ? `<div class="notice error" role="alert">${escapeHtml(errorText)}<button data-action="dismiss-error" aria-label="关闭错误">×</button></div>` : ""}
    ${progressText ? `<div class="notice progress" role="status"><span class="pulse"></span>${escapeHtml(progressText)}</div>` : ""}
    <main>${content}</main>
  `;
  wireCommonActions();
}

function render(): void {
  if (!state) {
    app.innerHTML = `<div class="loading"><span class="spinner"></span><p>正在载入 Hot 100…</p></div>`;
    return;
  }
  if (page === "list") {
    renderList();
  } else if (page === "settings") {
    renderSettings();
  } else {
    renderDetail();
  }
}

function renderList(): void {
  if (!state) return;
  const currentState = state;
  const categories = ["全部", ...new Set(currentState.problems.map((problem) => problem.category))];
  const lowered = query.trim().toLocaleLowerCase();
  const filtered = currentState.problems.filter((problem) => {
    const matchesCategory = category === "全部" || problem.category === category;
    const haystack = `${problem.order} ${problem.leetcodeId} ${problem.title} ${problem.titleEn ?? ""}`.toLocaleLowerCase();
    return matchesCategory && (!lowered || haystack.includes(lowered));
  });
  const cards = filtered.map((problem) => `
    <button class="problem-card ${problem.order === currentState.selectedProblem.order ? "is-selected" : ""}" data-action="select-problem" data-order="${problem.order}" ${problem.order === currentState.selectedProblem.order ? 'aria-current="true"' : ""}>
      <span class="problem-index">${String(problem.order).padStart(3, "0")}</span>
      <span class="problem-main">
        <strong>${escapeHtml(problem.title)}</strong>
        <small>LC ${problem.leetcodeId} · ${escapeHtml(problem.category)}</small>
      </span>
      <span class="difficulty ${problem.difficulty}">${difficultyLabel(problem.difficulty)}</span>
    </button>
  `).join("");

  renderShell(`
    <section class="hero">
      <p>在唯一的 Python 文件中作答，用本地样例观察行为，再交给 AI 做一次有上下文的代码评审。</p>
      <div class="hero-stat"><strong>${filtered.length}</strong><span>/ 100 题</span></div>
    </section>
    <section class="filters" aria-label="题目筛选">
      <label class="search-box">
        <span>⌕</span>
        <input id="problem-search" type="search" placeholder="搜索题目或编号" value="${escapeHtml(query)}" aria-label="搜索题目">
      </label>
      <select id="category-filter" aria-label="按分类筛选">
        ${categories.map((item) => `<option value="${escapeHtml(item)}" ${item === category ? "selected" : ""}>${escapeHtml(item)}</option>`).join("")}
      </select>
    </section>
    <section class="problem-list" aria-label="Hot 100 题目列表">
      ${cards || `<div class="empty">没有匹配的题目。</div>`}
    </section>
  `, "题目库");

  document.getElementById("problem-search")?.addEventListener("input", (event) => {
    query = (event.target as HTMLInputElement).value;
    renderList();
    const input = document.getElementById("problem-search") as HTMLInputElement | null;
    input?.focus();
    input?.setSelectionRange(query.length, query.length);
  });
  document.getElementById("category-filter")?.addEventListener("change", (event) => {
    category = (event.target as HTMLSelectElement).value;
    renderList();
  });
  document.querySelectorAll<HTMLElement>("[data-action='select-problem']").forEach((element) => {
    element.addEventListener("click", () => post({ type: "selectProblem", order: Number(element.dataset.order) }));
  });
  if (restoreSelectedProblemOnListRender) {
    restoreSelectedProblemOnListRender = false;
    const selectedCard = document.querySelector<HTMLElement>(`[data-action="select-problem"][data-order="${currentState.selectedProblem.order}"]`);
    requestAnimationFrame(() => {
      selectedCard?.scrollIntoView({ block: "center" });
      selectedCard?.focus({ preventScroll: true });
    });
  }
}

function renderDetail(): void {
  if (!state) return;
  const currentState = state;
  const problem = currentState.selectedProblem;
  const acmExample = problem.testCases[0];
  if (!acmExample) {
    throw new Error(`第 ${problem.order} 题缺少 ACM 样例。`);
  }
  const selectedSession = currentState.sessions.find((session) => session.id === currentState.selectedSessionId) ?? currentState.sessions.at(-1);
  renderShell(`
    <section class="problem-heading">
      <div class="heading-line">
        <span class="problem-index large">${String(problem.order).padStart(3, "0")}</span>
        <span class="difficulty ${problem.difficulty}">${difficultyLabel(problem.difficulty)}</span>
      </div>
      <h1>${escapeHtml(problem.title)}</h1>
      <p>${escapeHtml(problem.titleEn ?? "")} · LeetCode ${problem.leetcodeId} · ${escapeHtml(problem.category)}</p>
      <a href="${escapeHtml(problem.sourceUrl)}" class="source-link">查看力扣原题 ↗</a>
    </section>

    <section class="panel markdown-body">
      <h2>题意</h2>
      ${markdown(getProblemDescriptionMarkdown(problem.statementMarkdown))}
    </section>

    <div class="section-title"><h2>ACM 输入输出</h2><span>唯一作答契约</span></div>
    <section class="io-grid">
      <article><span>STDIN</span><p>${escapeHtml(problem.inputFormat)}</p></article>
      <article><span>STDOUT</span><p>${escapeHtml(problem.outputFormat)}</p></article>
    </section>

    <section class="panel acm-example">
      <div class="section-title"><h2>ACM 样例</h2><span>${escapeHtml(acmExample.rationale)}</span></div>
      <div class="acm-example-grid">
        <article><span>输入</span><pre>${escapeHtml(acmExample.input)}</pre></article>
        <article><span>输出</span><pre>${escapeHtml(acmExample.expectedOutput)}</pre></article>
      </div>
    </section>

    <details class="panel constraints-panel">
      <summary>数据约束 <span>${problem.constraints.length} 项</span></summary>
      <div class="markdown-body">${markdown(formatProblemConstraints(problem))}</div>
    </details>

    <details class="panel cases-panel">
      <summary>全部内置测试数据 <span>${problem.testCases.length} 组</span></summary>
      ${problem.testCases.map((testCase) => `
        <article class="case-preview">
          <header><strong>${escapeHtml(testCase.rationale)}</strong><span>${testCase.kind === "normal" ? "普通" : "边界"}</span></header>
          <label>输入</label><pre>${escapeHtml(testCase.input)}</pre>
          <label>期望输出</label><pre>${escapeHtml(testCase.expectedOutput)}</pre>
        </article>
      `).join("")}
    </details>

    <section class="action-row">
      <button class="button secondary" data-action="run" ${currentState.busy ? "disabled" : ""}>▶ 运行样例</button>
      <button class="button primary" data-action="review" ${currentState.busy ? "disabled" : ""}>✦ AI 评审</button>
    </section>

    ${currentState.manualResults.length ? renderResults(currentState.manualResults, "最近一次手动运行") : ""}
    ${renderSessions(selectedSession)}
  `, problem.title, true);

  document.querySelector<HTMLElement>("[data-action='run']")?.addEventListener("click", () => post({ type: "runSamples" }));
  document.querySelector<HTMLElement>("[data-action='review']")?.addEventListener("click", () => post({ type: "startReview" }));
  document.getElementById("session-select")?.addEventListener("change", (event) => {
    post({ type: "selectSession", sessionId: (event.target as HTMLSelectElement).value });
  });
  document.getElementById("follow-up-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("follow-up-input") as HTMLTextAreaElement | null;
    if (input?.value.trim()) {
      post({ type: "followUp", content: input.value });
      input.value = "";
    }
  });
  document.querySelector<HTMLElement>("[data-action='cancel']")?.addEventListener("click", () => post({ type: "cancelRequest" }));
}

function renderResults(results: ExecutionResult[], title: string): string {
  return `
    <section class="panel results-panel">
      <div class="section-title"><h2>${escapeHtml(title)}</h2><span>不作语义判题</span></div>
      ${results.map((result, index) => `
        <details class="result-item" ${index === 0 ? "open" : ""}>
          <summary><strong>样例 ${index + 1}</strong><span>${escapeHtml(statusLabel(result))} · ${result.durationMs} ms</span></summary>
          <label>输入</label><pre>${escapeHtml(result.input)}</pre>
          <label>期望输出</label><pre>${escapeHtml(result.expectedOutput)}</pre>
          <label>实际输出</label><pre>${escapeHtml(result.actualOutput || "(无输出)")}</pre>
          ${result.stderr ? `<label>stderr</label><pre class="stderr">${escapeHtml(result.stderr)}</pre>` : ""}
        </details>
      `).join("")}
    </section>
  `;
}

function renderSessions(selectedSession: ReviewSession | undefined): string {
  if (!state) return "";
  if (!state.sessions.length) {
    return `<section class="panel empty review-empty"><strong>还没有 AI 评审</strong><p>点击“AI 评审”后，插件会重新运行 5 组样例并创建一份不可变代码快照。</p></section>`;
  }
  const session = selectedSession ?? state.sessions.at(-1)!;
  const messages = session.messages.map((message) => `
    <article class="chat-message ${message.role} ${message.status}" data-message-id="${message.id}">
      <header><strong>${message.role === "assistant" ? "AI 评审" : "你的追问"}</strong><span>${formatDate(message.createdAt)}</span></header>
      <div class="message-body">${message.role === "assistant" ? markdown(message.content || "正在思考…", true) : `<p>${escapeHtml(message.content)}</p>`}</div>
      ${message.error ? `<div class="message-error">${escapeHtml(message.error)}</div>` : ""}
    </article>
  `).join("");
  return `
    <section class="review-section">
      <div class="section-title"><h2>AI 对话</h2><span>${state.sessions.length} 次评审</span></div>
      <select id="session-select" aria-label="选择评审会话">
        ${state.sessions.slice().reverse().map((item, index) => `<option value="${item.id}" ${item.id === session.id ? "selected" : ""}>${index === 0 ? "最新 · " : ""}${formatDate(item.createdAt)} · ${escapeHtml(item.model)}</option>`).join("")}
      </select>
      <div class="snapshot-note">代码快照：${escapeHtml(session.sourceFile)} · 模型：${escapeHtml(session.model)}</div>
      ${renderResults(session.executionResults, "本次评审运行记录")}
      <div class="chat-list">${messages}</div>
      <form id="follow-up-form" class="follow-up-form">
        <label for="follow-up-input">继续追问当前代码快照</label>
        <textarea id="follow-up-input" rows="3" placeholder="例如：这个解法在空数组时会发生什么？" ${state.busy ? "disabled" : ""}></textarea>
        <div class="form-actions">
          ${state.streaming ? `<button type="button" class="button danger" data-action="cancel">取消生成</button>` : ""}
          <button type="submit" class="button primary" ${state.busy ? "disabled" : ""}>发送追问</button>
        </div>
      </form>
    </section>
  `;
}

function renderSettings(): void {
  if (!state) return;
  const settings = settingsDraft ?? state.settings;
  const piStatus = state.localPiStatus;
  const piRunning = Boolean(piStatus?.running);

  renderShell(`
    <section class="settings-intro">
      <span class="eyebrow">LOCAL CONFIGURATION</span>
      <h1>连接你的模型</h1>
      <p>配置保存在本机 IDE 全局状态中，不会写入当前工作区，也不会自动同步。</p>
    </section>

    <section class="panel pi-server-card">
      <div class="pi-card-header">
        <div class="pi-title-block">
          <strong>本地 Pi 服务</strong>
          <span class="status-badge ${piRunning ? "online" : "offline"}">${piRunning ? `🟢 运行中 · 端口 ${piStatus?.port || 8000}` : "⚪ 未运行"}</span>
        </div>
        <div class="pi-card-actions">
          ${
            piRunning
              ? `<button type="button" class="button secondary compact" data-action="stop-pi">⏹ 停止服务</button>`
              : `<button type="button" class="button primary compact" data-action="start-pi">🚀 一键启动 Pi 服务</button>`
          }
        </div>
      </div>
      <p class="pi-desc">${piRunning ? `本地服务运行在 ${escapeHtml(piStatus?.url)}，已自动连接你配置的 Pi 模型。` : `点击启动后将在本地 8000 端口拉起 Pi 桥接服务，并自动填入 Base URL 与推荐模型。`}</p>
    </section>

    <form id="settings-form" class="settings-form panel">
      <label for="base-url">Base URL</label>
      <div class="presets-row" aria-label="端点预设">
        <button type="button" class="preset-chip" data-preset-url="http://127.0.0.1:11434/v1" title="填入 Ollama 本地端点">Ollama (11434)</button>
        <button type="button" class="preset-chip" data-preset-url="http://127.0.0.1:1234/v1" title="填入 LM Studio 本地端点">LM Studio (1234)</button>
        <button type="button" class="preset-chip" data-preset-url="http://127.0.0.1:8000/v1" title="填入本地服务或 Pi 网关端点">本地服务/Pi (8000)</button>
        <button type="button" class="preset-chip" data-preset-url="https://api.deepseek.com/v1" data-preset-model="deepseek-chat" title="填入 DeepSeek 官方端点">DeepSeek</button>
      </div>
      <input id="base-url" type="url" value="${escapeHtml(settings.baseUrl)}" placeholder="http://127.0.0.1:11434/v1 或 https://api.deepseek.com/v1">
      <small>填写包含版本前缀的 API 根地址；插件只会追加 /models 或 /chat/completions。</small>

      <label for="api-key">API Key</label>
      <input id="api-key" type="password" autocomplete="off" value="${escapeHtml(settings.apiKey)}" placeholder="云端 API 必填，本地服务（如 127.0.0.1）可留空">
      <small>本地模型/代理服务可留空；云端服务需提供 Bearer Key。</small>

      <label for="model-id">模型 ID</label>
      <div class="inline-field">
        <input id="model-id" list="model-options" value="${escapeHtml(settings.model)}" placeholder="选择或直接填写模型 ID">
        <button type="button" class="button secondary compact" data-action="load-models">加载列表</button>
      </div>
      <datalist id="model-options">
        ${availableModels.map((model) => `<option value="${escapeHtml(model)}"></option>`).join("")}
      </datalist>

      <label for="python-command">Python 命令</label>
      <input id="python-command" type="text" value="${escapeHtml(settings.pythonCommand)}" placeholder="python">
      <small>支持 python、python3、py 或解释器绝对路径；不会自动尝试其他命令。</small>

      <button type="submit" class="button primary full">保存全局设置</button>
    </form>
    <section class="privacy-note">
      <strong>本地明文存储</strong>
      <p>API Key 按本项目约定不做额外加密。请只在你信任的本机用户环境中使用。</p>
    </section>
  `, "设置", true);

  document.querySelector<HTMLElement>("[data-action='start-pi']")?.addEventListener("click", () => {
    progressText = "正在启动本地 Pi 服务…";
    errorText = "";
    renderSettings();
    post({ type: "startLocalPi" });
  });

  document.querySelector<HTMLElement>("[data-action='stop-pi']")?.addEventListener("click", () => {
    progressText = "正在停止本地 Pi 服务…";
    errorText = "";
    renderSettings();
    post({ type: "stopLocalPi" });
  });

  document.querySelectorAll<HTMLElement>("[data-preset-url]").forEach((element) => {
    element.addEventListener("click", () => {
      const url = element.dataset.presetUrl;
      if (url) {
        const baseUrlInput = document.getElementById("base-url") as HTMLInputElement | null;
        if (baseUrlInput) {
          baseUrlInput.value = url;
        }
        const model = element.dataset.presetModel;
        if (model) {
          const modelInput = document.getElementById("model-id") as HTMLInputElement | null;
          if (modelInput && !modelInput.value) {
            modelInput.value = model;
          }
        }
        settingsDraft = readSettingsForm();
      }
    });
  });

  document.querySelector<HTMLElement>("[data-action='load-models']")?.addEventListener("click", () => {
    const draft = readSettingsForm();
    settingsDraft = draft;
    progressText = "正在加载模型列表…";
    errorText = "";
    renderSettings();
    post({ type: "loadModels", apiKey: draft.apiKey, baseUrl: draft.baseUrl });
  });
  document.getElementById("settings-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const next = readSettingsForm();
    settingsDraft = next;
    post({ type: "saveSettings", settings: next });
  });
  document.querySelectorAll<HTMLInputElement>("#settings-form input").forEach((input) => {
    input.addEventListener("input", () => { settingsDraft = readSettingsForm(); });
  });
}

function readSettingsForm(): AppSettings {
  return {
    apiKey: (document.getElementById("api-key") as HTMLInputElement).value,
    baseUrl: (document.getElementById("base-url") as HTMLInputElement).value,
    model: (document.getElementById("model-id") as HTMLInputElement).value,
    pythonCommand: (document.getElementById("python-command") as HTMLInputElement).value,
  };
}

function wireCommonActions(): void {
  document.querySelector<HTMLElement>("[data-action='back']")?.addEventListener("click", () => {
    page = "list";
    restoreSelectedProblemOnListRender = true;
    render();
  });
  document.querySelector<HTMLElement>("[data-action='settings']")?.addEventListener("click", () => {
    page = "settings";
    render();
  });
  document.querySelector<HTMLElement>("[data-action='dismiss-error']")?.addEventListener("click", () => {
    errorText = "";
    render();
  });
}

window.addEventListener("message", (event: MessageEvent<HostMessage>) => {
  const message = event.data;
  switch (message.type) {
    case "hydrate":
      state = message.payload as ViewState;
      settingsDraft = { ...state.settings };
      render();
      break;
    case "stateUpdated":
      state = message.payload as ViewState;
      if (page !== "settings") {
        settingsDraft = undefined;
      }
      render();
      break;
    case "navigate":
      page = message.page;
      if (page === "list") {
        restoreSelectedProblemOnListRender = true;
      }
      render();
      break;
    case "runStarted":
      if (state) state.busy = true;
      progressText = message.purpose === "manual" ? "正在运行本地样例 0/5…" : "正在为 AI 评审重新运行样例 0/5…";
      errorText = "";
      render();
      break;
    case "runProgress":
      progressText = `正在运行本地样例 ${message.completed}/${message.total}…`;
      render();
      break;
    case "runFinished":
      progressText = message.purpose === "manual" ? "本地样例运行完成；结果未发送给 AI。" : "样例运行完成，正在创建 AI 评审…";
      if (state && message.purpose === "manual") state.manualResults = message.results;
      render();
      break;
    case "streamStarted":
      if (state) {
        state.busy = true;
        state.streaming = true;
      }
      progressText = "AI 正在生成回复…";
      render();
      break;
    case "streamDelta": {
      const session = state?.sessions.find((item) => item.id === message.sessionId);
      const chatMessage = session?.messages.find((item) => item.id === message.messageId);
      if (chatMessage) chatMessage.content += message.delta;
      const messageElement = document.querySelector<HTMLElement>(`[data-message-id="${message.messageId}"]`);
      const body = messageElement?.querySelector<HTMLElement>(".message-body");
      if (body && chatMessage) {
        body.textContent = chatMessage.content || "正在思考…";
        body.classList.add("streaming-plain");
      }
      messageElement?.scrollIntoView({ block: "end" });
      break;
    }
    case "streamFinished": {
      const session = state?.sessions.find((item) => item.id === message.sessionId);
      const chatMessage = session?.messages.find((item) => item.id === message.messageId);
      if (chatMessage) {
        chatMessage.status = message.status;
        chatMessage.error = message.error;
      }
      if (state) {
        state.streaming = false;
        state.busy = false;
      }
      progressText = "";
      render();
      break;
    }
    case "modelsLoaded":
      availableModels = message.models;
      progressText = `已加载 ${message.models.length} 个模型，可从输入框选择。`;
      render();
      break;
    case "localPiStatus":
      if (state) {
        state.localPiStatus = message.status;
        if (message.status.running && (!state.settings.baseUrl || state.settings.baseUrl.includes("127.0.0.1") || state.settings.baseUrl.includes("localhost"))) {
          state.settings.baseUrl = message.status.url;
          if (!state.settings.model) {
            state.settings.model = message.status.defaultModel;
          }
        }
      }
      progressText = message.message || "";
      errorText = "";
      render();
      break;
    case "settingsSaved":
      progressText = "设置已保存。";
      errorText = "";
      settingsDraft = undefined;
      render();
      break;
    case "error":
      progressText = "";
      errorText = message.message;
      render();
      break;
  }
});

post({ type: "ready" });
render();
