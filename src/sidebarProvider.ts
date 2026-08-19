import { randomBytes, randomUUID } from "node:crypto";
import * as vscode from "vscode";
import { LocalPiServer } from "./localPiServer";
import { isLocalEndpoint, OpenAIClient, validateSettings } from "./openAIClient";
import { buildChatMessages } from "./prompt";
import { ProblemRepository } from "./problemRepository";
import { PythonRunner } from "./pythonRunner";
import { SettingsStore } from "./settingsStore";
import { StateStore } from "./stateStore";
import type {
  AppSettings,
  ChatMessage,
  HostMessage,
  MessageStatus,
  ReviewSession,
  WebviewRequest,
} from "./types";

type Page = "list" | "detail" | "settings";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assertReviewSettings(settings: AppSettings): void {
  validateSettings(settings);
}

export class SidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewId = "hot100Ai.sidebar";

  private view?: vscode.WebviewView;
  private busy = false;
  private activeRequest?: AbortController;
  private manualResults: unknown[] = [];

  private readonly problems = new ProblemRepository();
  private readonly settings: SettingsStore;
  private readonly state: StateStore;
  private readonly runner: PythonRunner;
  private readonly client = new OpenAIClient();
  private readonly localPiServer = new LocalPiServer();

  public constructor(private readonly context: vscode.ExtensionContext) {
    this.settings = new SettingsStore(context.globalState);
    this.state = new StateStore(context.workspaceState);
    this.runner = new PythonRunner(context);
    context.subscriptions.push({
      dispose: () => void this.localPiServer.stop(),
    });
  }

  public resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, "dist"),
        vscode.Uri.joinPath(this.context.extensionUri, "media"),
      ],
    };
    view.webview.html = this.getHtml(view.webview);
    view.webview.onDidReceiveMessage(
      (request: WebviewRequest) => void this.handleRequest(request),
      undefined,
      this.context.subscriptions,
    );
    view.onDidDispose(() => {
      this.view = undefined;
    });
  }

  public async reveal(page: Page = "detail"): Promise<void> {
    await vscode.commands.executeCommand("workbench.view.extension.hot100Ai");
    await this.post({ type: "navigate", page });
  }

  public async runManual(): Promise<void> {
    await this.reveal("detail");
    await this.executeSamples("manual");
  }

  public async startReview(): Promise<void> {
    await this.reveal("detail");
    if (this.busy) {
      throw new Error("已有任务正在进行，请等待完成或取消当前 AI 请求。");
    }
    const settings = this.settings.get();
    assertReviewSettings(settings);
    await this.ensureLocalServerIfConfigured(settings.baseUrl);
    const problem = this.problems.getByOrder(this.state.getSelectedProblemOrder());
    this.busy = true;
    await this.post({ type: "runStarted", purpose: "review" });
    try {
      const snapshot = await this.runner.runCurrentAnswer(
        problem.testCases,
        settings.pythonCommand,
        (completed, total) => void this.post({ type: "runProgress", completed, total }),
      );
      await this.post({ type: "runFinished", purpose: "review", results: snapshot.executionResults });

      const assistant: ChatMessage = {
        id: randomUUID(),
        role: "assistant",
        content: "",
        createdAt: new Date().toISOString(),
        status: "streaming",
      };
      const session: ReviewSession = {
        id: randomUUID(),
        problemOrder: problem.order,
        createdAt: new Date().toISOString(),
        model: settings.model,
        codeSnapshot: snapshot.code,
        sourceFile: snapshot.sourceFile,
        executionResults: snapshot.executionResults,
        messages: [assistant],
      };
      await this.state.addSession(session);
      await this.postState();
      await this.streamIntoSession(problem.order, session, assistant, settings);
    } finally {
      this.busy = false;
      this.activeRequest = undefined;
      await this.postState();
    }
  }

  private async executeSamples(purpose: "manual" | "review"): Promise<void> {
    if (this.busy) {
      throw new Error("已有任务正在进行。");
    }
    const problem = this.problems.getByOrder(this.state.getSelectedProblemOrder());
    const settings = this.settings.get();
    this.busy = true;
    await this.post({ type: "runStarted", purpose });
    try {
      const snapshot = await this.runner.runCurrentAnswer(
        problem.testCases,
        settings.pythonCommand,
        (completed, total) => void this.post({ type: "runProgress", completed, total }),
      );
      this.manualResults = snapshot.executionResults;
      await this.post({ type: "runFinished", purpose, results: snapshot.executionResults });
    } finally {
      this.busy = false;
      await this.postState();
    }
  }

  private async followUp(content: string): Promise<void> {
    if (this.busy) {
      throw new Error("已有任务正在进行，请等待完成或取消当前 AI 请求。");
    }
    const trimmed = content.trim();
    if (!trimmed) {
      throw new Error("追问内容不能为空。");
    }
    const order = this.state.getSelectedProblemOrder();
    const session = this.state.getSelectedSession(order);
    if (!session) {
      throw new Error("请先完成一次 AI 评审，再继续追问。");
    }
    const settings = this.settings.get();
    assertReviewSettings(settings);
    await this.ensureLocalServerIfConfigured(settings.baseUrl);
    if (settings.model !== session.model) {
      throw new Error(`当前会话绑定模型 ${session.model}；如需使用 ${settings.model}，请重新发起评审。`);
    }

    const now = new Date().toISOString();
    const userMessage: ChatMessage = {
      id: randomUUID(),
      role: "user",
      content: trimmed,
      createdAt: now,
      status: "complete",
    };
    const assistant: ChatMessage = {
      id: randomUUID(),
      role: "assistant",
      content: "",
      createdAt: now,
      status: "streaming",
    };
    await this.state.appendMessages(session, [userMessage, assistant]);
    await this.postState();

    this.busy = true;
    try {
      await this.streamIntoSession(order, session, assistant, settings);
    } finally {
      this.busy = false;
      this.activeRequest = undefined;
      await this.postState();
    }
  }

  private async streamIntoSession(
    problemOrder: number,
    session: ReviewSession,
    assistant: ChatMessage,
    settings: AppSettings,
  ): Promise<void> {
    const problem = this.problems.getByOrder(problemOrder);
    this.activeRequest = new AbortController();
    await this.post({ type: "streamStarted", sessionId: session.id, messageId: assistant.id });
    let status: MessageStatus = "complete";
    let failure: string | undefined;
    try {
      await this.client.streamChat(
        settings,
        buildChatMessages(problem, session),
        (delta) => {
          assistant.content += delta;
          void this.post({
            type: "streamDelta",
            sessionId: session.id,
            messageId: assistant.id,
            delta,
          });
        },
        this.activeRequest.signal,
      );
    } catch (error) {
      if (this.activeRequest.signal.aborted) {
        status = "cancelled";
        failure = "用户已取消请求。";
      } else {
        status = "failed";
        failure = errorMessage(error);
      }
    }
    assistant.status = status;
    assistant.error = failure;
    await this.state.persist();
    await this.post({
      type: "streamFinished",
      sessionId: session.id,
      messageId: assistant.id,
      status,
      error: failure,
    });
  }

  private async ensureLocalServerIfConfigured(baseUrl: string): Promise<void> {
    try {
      const url = new URL(baseUrl);
      if (isLocalEndpoint(url) && (url.port === "8000" || url.port === String(this.localPiServer.getStatus().port))) {
        if (!this.localPiServer.getStatus().running) {
          await this.localPiServer.start(url.port ? Number(url.port) : 8000);
        }
      }
    } catch {
      // ignore
    }
  }

  private async handleStartLocalPi(port?: number): Promise<void> {
    const status = await this.localPiServer.start(port || 8000);
    const current = this.settings.get();
    if (!current.baseUrl || current.baseUrl.includes("127.0.0.1") || current.baseUrl.includes("localhost")) {
      const updated: AppSettings = {
        ...current,
        baseUrl: status.url,
        model: current.model || status.defaultModel,
      };
      await this.settings.save(updated);
    }
    await this.post({ type: "localPiStatus", status, message: `本地 Pi 服务已在 ${status.url} 启动` });
    await this.postState();
  }

  private async handleStopLocalPi(): Promise<void> {
    await this.localPiServer.stop();
    const status = this.localPiServer.getStatus();
    await this.post({ type: "localPiStatus", status, message: "本地 Pi 服务已停止" });
    await this.postState();
  }

  private cancelActiveRequest(): void {
    if (!this.activeRequest) {
      throw new Error("当前没有可取消的 AI 请求。");
    }
    this.activeRequest.abort();
  }

  private async loadModels(apiKey: string, baseUrl: string): Promise<void> {
    await this.ensureLocalServerIfConfigured(baseUrl);
    const models = await this.client.listModels(apiKey.trim(), baseUrl.trim().replace(/\/+$/u, ""));
    await this.post({ type: "modelsLoaded", models });
  }

  private async saveSettings(settings: AppSettings): Promise<void> {
    const saved = await this.settings.save(settings);
    await this.post({ type: "settingsSaved", settings: this.settings.toPublic(saved) });
    await this.postState();
  }

  private async handleRequest(request: WebviewRequest): Promise<void> {
    try {
      switch (request.type) {
        case "ready":
          await this.postState("hydrate");
          break;
        case "selectProblem":
          this.problems.getByOrder(request.order);
          await this.state.selectProblem(request.order);
          this.manualResults = [];
          await this.postState();
          await this.post({ type: "navigate", page: "detail" });
          break;
        case "runSamples":
          await this.executeSamples("manual");
          break;
        case "startReview":
          await this.startReview();
          break;
        case "followUp":
          await this.followUp(request.content);
          break;
        case "cancelRequest":
          this.cancelActiveRequest();
          break;
        case "loadModels":
          await this.loadModels(request.apiKey, request.baseUrl);
          break;
        case "saveSettings":
          await this.saveSettings(request.settings);
          break;
        case "selectSession":
          await this.state.selectSession(this.state.getSelectedProblemOrder(), request.sessionId);
          await this.postState();
          break;
        case "openSettings":
          await this.post({ type: "navigate", page: "settings" });
          break;
        case "showProblemList":
          await this.post({ type: "navigate", page: "list" });
          break;
        case "startLocalPi":
          await this.handleStartLocalPi(request.port);
          break;
        case "stopLocalPi":
          await this.handleStopLocalPi();
          break;
      }
    } catch (error) {
      await this.post({ type: "error", operation: request.type, message: errorMessage(error) });
    }
  }

  private createViewPayload(): unknown {
    const selectedProblemOrder = this.state.getSelectedProblemOrder();
    const selectedProblem = this.problems.getByOrder(selectedProblemOrder);
    const sessions = this.state.getSessions(selectedProblemOrder);
    return {
      problems: this.problems.getSummaries(),
      selectedProblem,
      sessions,
      selectedSessionId: this.state.getSelectedSession(selectedProblemOrder)?.id,
      settings: this.settings.get(),
      publicSettings: this.settings.toPublic(),
      localPiStatus: this.localPiServer.getStatus(),
      manualResults: this.manualResults,
      busy: this.busy,
      streaming: Boolean(this.activeRequest),
    };
  }

  private async postState(type: "hydrate" | "stateUpdated" = "stateUpdated"): Promise<void> {
    await this.post({ type, payload: this.createViewPayload() });
  }

  private async post(message: HostMessage): Promise<void> {
    await this.view?.webview.postMessage(message);
  }

  private getHtml(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString("base64");
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "dist", "webview.js"));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "media", "styles.css"));
    const katexStyleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "dist", "webview.css"));
    return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src ${webview.cspSource}; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
  <link rel="stylesheet" href="${styleUri}">
  <link rel="stylesheet" href="${katexStyleUri}">
  <title>Hot 100 AI</title>
</head>
<body>
  <div id="app" aria-live="polite"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
