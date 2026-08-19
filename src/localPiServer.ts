import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

export interface LocalPiStatus {
  running: boolean;
  port: number;
  url: string;
  defaultModel: string;
}

export class LocalPiServer {
  private server?: Server;
  private port = 8000;
  private running = false;
  private activeProcesses = new Set<ChildProcess>();

  public getStatus(): LocalPiStatus {
    return {
      running: this.running,
      port: this.port,
      url: `http://127.0.0.1:${this.port}/v1`,
      defaultModel: this.getDefaultModel(),
    };
  }

  public getPiDir(): string {
    return join(homedir(), ".pi", "agent");
  }

  public getDefaultProvider(): string {
    try {
      const settingsPath = join(this.getPiDir(), "settings.json");
      if (existsSync(settingsPath)) {
        const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as {
          defaultProvider?: string;
        };
        if (settings.defaultProvider) {
          return settings.defaultProvider;
        }
      }
    } catch {
      // ignore
    }
    return "antigravity";
  }

  public getLocalModels(): string[] {
    const models: string[] = [];
    try {
      const modelsPath = join(this.getPiDir(), "models.json");
      if (existsSync(modelsPath)) {
        const content = JSON.parse(readFileSync(modelsPath, "utf8")) as {
          providers?: Record<string, { modelOverrides?: Record<string, unknown> }>;
        };
        if (content.providers) {
          for (const [providerName, providerConfig] of Object.entries(content.providers)) {
            if (providerConfig.modelOverrides) {
              for (const modelId of Object.keys(providerConfig.modelOverrides)) {
                models.push(modelId);
              }
            }
          }
        }
      }
    } catch {
      // ignore
    }

    if (!models.length) {
      models.push("gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.1-pro");
    }

    return [...new Set(models)];
  }

  public getDefaultModel(): string {
    try {
      const settingsPath = join(this.getPiDir(), "settings.json");
      if (existsSync(settingsPath)) {
        const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as {
          defaultModel?: string;
        };
        if (settings.defaultModel) {
          return settings.defaultModel;
        }
      }
    } catch {
      // ignore
    }
    return "gemini-3.7-flash";
  }

  public async start(requestedPort = 8000): Promise<LocalPiStatus> {
    if (this.running && this.server) {
      return this.getStatus();
    }

    await this.stop();

    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        this.handleRequest(req, res).catch((err) => {
          if (!res.headersSent) {
            res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ error: { message: err instanceof Error ? err.message : String(err) } }));
          }
        });
      });

      server.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "EADDRINUSE") {
          reject(new Error(`本地端口 ${requestedPort} 已被占用，请先释放或更换端口。`));
        } else {
          reject(error);
        }
      });

      server.listen(requestedPort, "127.0.0.1", () => {
        const address = server.address();
        if (address && typeof address === "object") {
          this.port = address.port;
        } else {
          this.port = requestedPort;
        }
        this.server = server;
        this.running = true;
        resolve(this.getStatus());
      });
    });
  }

  public async stop(): Promise<void> {
    for (const process of this.activeProcesses) {
      try {
        process.kill();
      } catch {
        // ignore
      }
    }
    this.activeProcesses.clear();

    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server?.close(() => resolve());
      });
      this.server = undefined;
    }
    this.running = false;
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? "/", `http://127.0.0.1:${this.port}`);
    const pathname = url.pathname.replace(/\/+$/u, "") || "/";

    if (pathname === "/v1/models" || pathname === "/models") {
      const models = this.getLocalModels();
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          object: "list",
          data: models.map((id) => ({ id, object: "model", created: Math.floor(Date.now() / 1000) })),
        }),
      );
      return;
    }

    if (pathname === "/v1/health" || pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ status: "ok", provider: "pi-local", models: this.getLocalModels() }));
      return;
    }

    if ((pathname === "/v1/chat/completions" || pathname === "/chat/completions") && req.method === "POST") {
      await this.handleChatCompletions(req, res);
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: { message: `未找到路径：${pathname}` } }));
  }

  private async handleChatCompletions(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const bodyText = await this.readRequestBody(req);
    let payload: {
      model?: string;
      messages?: Array<{ role?: string; content?: string }>;
      stream?: boolean;
    };
    try {
      payload = JSON.parse(bodyText) as typeof payload;
    } catch {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: { message: "请求体不是合法的 JSON。" } }));
      return;
    }

    const messages = Array.isArray(payload.messages) ? payload.messages : [];
    const model = payload.model || this.getDefaultModel();
    const prompt = this.composePromptFromMessages(messages);

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });

    const isWindows = process.platform === "win32";
    const piCmd = isWindows ? "pi.cmd" : "pi";
    const provider = this.getDefaultProvider();
    const piArgs = ["-p", "--no-tools"];
    if (provider) {
      piArgs.push("--provider", provider);
    }
    if (model) {
      piArgs.push("--model", model);
    }

    const child = spawn(piCmd, piArgs, {
      shell: isWindows,
      env: {
        ...process.env,
        PI_OFFLINE: "0",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    this.activeProcesses.add(child);

    // 写入 Prompt 到 stdin
    child.stdin.write(prompt, "utf8");
    child.stdin.end();

    let clientDisconnected = false;
    let stdoutBuffer = "";
    let stderrBuffer = "";

    req.on("close", () => {
      clientDisconnected = true;
      try {
        child.kill();
      } catch {
        // ignore
      }
      this.activeProcesses.delete(child);
    });

    child.stdout.on("data", (chunk: Buffer) => {
      if (clientDisconnected) return;
      const text = chunk.toString("utf8");
      stdoutBuffer += text;
      if (text) {
        const ssePayload = {
          id: `chatcmpl-${Date.now()}`,
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
        };
        res.write(`data: ${JSON.stringify(ssePayload)}\n\n`);
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderrBuffer += chunk.toString("utf8");
    });

    child.on("close", (code) => {
      this.activeProcesses.delete(child);
      if (!clientDisconnected) {
        if (code !== 0 && !stdoutBuffer.trim()) {
          const errorPayload = {
            error: { message: `Pi 执行返回错误（退出码 ${code}）：${stderrBuffer.slice(0, 500) || "未收到模型输出"}` },
          };
          res.write(`data: ${JSON.stringify(errorPayload)}\n\n`);
        }
        res.write("data: [DONE]\n\n");
        res.end();
      }
    });

    child.on("error", (err) => {
      this.activeProcesses.delete(child);
      if (!clientDisconnected) {
        const errorPayload = {
          error: { message: `启动 Pi 进程失败：${err.message}` },
        };
        res.write(`data: ${JSON.stringify(errorPayload)}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
      }
    });
  }

  private composePromptFromMessages(messages: Array<{ role?: string; content?: string }>): string {
    const parts: string[] = [];
    for (const msg of messages) {
      if (!msg.content) continue;
      if (msg.role === "system") {
        parts.push(`[系统指示]\n${msg.content}`);
      } else if (msg.role === "user") {
        parts.push(`[用户]\n${msg.content}`);
      } else if (msg.role === "assistant") {
        parts.push(`[评审员]\n${msg.content}`);
      } else {
        parts.push(msg.content);
      }
    }
    return parts.join("\n\n---\n\n");
  }

  private readRequestBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      let data = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        data += chunk;
        if (data.length > 5 * 1024 * 1024) {
          reject(new Error("请求体过大。"));
        }
      });
      req.on("end", () => resolve(data));
      req.on("error", reject);
    });
  }
}
