import type { AppSettings } from "./types";
import type { OpenAIMessage } from "./prompt";

const REQUEST_TIMEOUT_MS = 120_000;
const MODEL_TIMEOUT_MS = 15_000;

export interface SseEvent {
  data: string;
}

export class SseParser {
  private buffer = "";
  private dataLines: string[] = [];

  public feed(chunk: string): SseEvent[] {
    this.buffer += chunk.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const events: SseEvent[] = [];
    let newline = this.buffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      if (line === "") {
        if (this.dataLines.length) {
          events.push({ data: this.dataLines.join("\n") });
          this.dataLines = [];
        }
      } else if (line.startsWith("data:")) {
        this.dataLines.push(line.slice(5).trimStart());
      }
      newline = this.buffer.indexOf("\n");
    }
    return events;
  }

  public finish(): SseEvent[] {
    const events = this.feed("\n\n");
    this.buffer = "";
    this.dataLines = [];
    return events;
  }
}

export function isLocalEndpoint(urlOrString: string | URL): boolean {
  try {
    const url = typeof urlOrString === "string" ? new URL(urlOrString) : urlOrString;
    const hostname = url.hostname.toLowerCase();
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "0.0.0.0" ||
      hostname === "[::1]" ||
      hostname === "::1" ||
      hostname.endsWith(".localhost") ||
      hostname.startsWith("127.")
    );
  } catch {
    return false;
  }
}

export function validateSettings(settings: AppSettings): URL {
  if (!settings.baseUrl) {
    throw new Error("请先配置 Base URL。");
  }
  let url: URL;
  try {
    url = new URL(settings.baseUrl);
  } catch {
    throw new Error("Base URL 格式无效，请输入有效的 URL（例如 http://127.0.0.1:11434/v1 或 https://api.deepseek.com/v1）。");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Base URL 只支持 http 或 https。");
  }
  const isLocal = isLocalEndpoint(url);
  if (!isLocal && !settings.apiKey.trim()) {
    throw new Error("云端 API 请先配置 API Key（本地服务可留空）。");
  }
  if (!settings.model) {
    throw new Error("请先选择或填写模型 ID。");
  }
  return url;
}

function getAuthHeader(apiKey: string): string {
  const trimmed = apiKey.trim();
  return trimmed ? `Bearer ${trimmed}` : "Bearer local";
}

function createTimedSignal(external: AbortSignal | undefined, timeoutMs: number): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const onAbort = () => controller.abort(external?.reason);
  external?.addEventListener("abort", onAbort, { once: true });
  const timeout = setTimeout(() => controller.abort(new Error("请求超时")), timeoutMs);
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timeout);
      external?.removeEventListener("abort", onAbort);
    },
  };
}

export function normalizeNetworkError(error: unknown, baseUrl: string): Error {
  if (error instanceof Error) {
    const msg = error.message;
    let urlObj: URL | undefined;
    try {
      urlObj = new URL(baseUrl);
    } catch {
      // ignore
    }
    const host = urlObj ? `${urlObj.hostname}:${urlObj.port || (urlObj.protocol === "https:" ? "443" : "80")}` : baseUrl;
    const isLocal = urlObj ? isLocalEndpoint(urlObj) : false;

    if (msg.includes("ECONNREFUSED") || msg.includes("fetch failed")) {
      if (isLocal) {
        return new Error(`无法连接到本地服务（${host}）。请确认本地大模型或代理服务（如 Ollama / LM Studio / Pi 代理）已在对应端口启动。`);
      }
      return new Error(`网络连接失败，无法连接到 ${host}。请检查网络或代理设置。`);
    }
    if (msg.includes("ETIMEDOUT") || msg.includes("请求超时") || (error.name === "AbortError" && msg.includes("超时"))) {
      return new Error(`连接 ${host} 请求超时。如果本地大模型正在加载权重，请稍候重试。`);
    }
    return error;
  }
  return new Error(String(error));
}

async function responseError(response: Response, baseUrl: string): Promise<Error> {
  const text = (await response.text()).slice(0, 4_096);
  let hint = "";
  if (response.status === 404) {
    hint = "（提示：请确认 Base URL 路径是否正确，通常需要包含 /v1 后缀，例如 http://127.0.0.1:11434/v1）";
  } else if (response.status === 401) {
    hint = "（提示：鉴权失败，请检查 API Key 是否正确）";
  }
  return new Error(`接口返回 HTTP ${response.status}${hint}${text ? `：${text}` : ""}`);
}

export class OpenAIClient {
  public async listModels(apiKey: string, baseUrl: string, external?: AbortSignal): Promise<string[]> {
    const cleanBaseUrl = baseUrl.trim().replace(/\/+$/u, "");
    const settings: AppSettings = { apiKey: apiKey.trim(), baseUrl: cleanBaseUrl, model: "placeholder", pythonCommand: "python" };
    validateSettings(settings);
    const timed = createTimedSignal(external, MODEL_TIMEOUT_MS);
    try {
      const response = await fetch(`${cleanBaseUrl}/models`, {
        headers: { Authorization: getAuthHeader(settings.apiKey) },
        signal: timed.signal,
      });
      if (!response.ok) {
        throw await responseError(response, cleanBaseUrl);
      }
      const payload = await response.json() as { data?: Array<{ id?: unknown }> };
      if (!Array.isArray(payload.data)) {
        throw new Error("模型列表响应缺少 data 数组。");
      }
      return [...new Set(payload.data.map((item) => item.id).filter((id): id is string => typeof id === "string" && Boolean(id)))].sort();
    } catch (error) {
      if (external?.aborted) {
        throw error;
      }
      throw normalizeNetworkError(error, cleanBaseUrl);
    } finally {
      timed.dispose();
    }
  }

  public async streamChat(
    settings: AppSettings,
    messages: OpenAIMessage[],
    onDelta: (delta: string) => void,
    external?: AbortSignal,
  ): Promise<void> {
    const cleanBaseUrl = settings.baseUrl.trim().replace(/\/+$/u, "");
    const effectiveSettings: AppSettings = { ...settings, baseUrl: cleanBaseUrl };
    validateSettings(effectiveSettings);
    const timed = createTimedSignal(external, REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${cleanBaseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: getAuthHeader(effectiveSettings.apiKey),
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({ model: effectiveSettings.model, messages, stream: true }),
        signal: timed.signal,
      });
      if (!response.ok) {
        throw await responseError(response, cleanBaseUrl);
      }
      if (!response.body) {
        throw new Error("流式响应没有可读取的 body。");
      }

      const parser = new SseParser();
      const decoder = new TextDecoder();
      let sawDone = false;
      const reader = response.body.getReader();
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) {
          break;
        }
        for (const event of parser.feed(decoder.decode(chunk.value, { stream: true }))) {
          if (this.consumeEvent(event, onDelta)) {
            sawDone = true;
          }
        }
        if (sawDone) {
          await reader.cancel();
          break;
        }
      }
      if (!sawDone) {
        for (const event of parser.feed(decoder.decode())) {
          if (this.consumeEvent(event, onDelta)) {
            sawDone = true;
          }
        }
        for (const event of parser.finish()) {
          if (this.consumeEvent(event, onDelta)) {
            sawDone = true;
          }
        }
      }
      if (!sawDone) {
        throw new Error("流式响应在 [DONE] 前结束。");
      }
    } catch (error) {
      if (external?.aborted) {
        throw error;
      }
      throw normalizeNetworkError(error, cleanBaseUrl);
    } finally {
      timed.dispose();
    }
  }

  private consumeEvent(event: SseEvent, onDelta: (delta: string) => void): boolean {
    if (event.data === "[DONE]") {
      return true;
    }
    let payload: { choices?: Array<{ delta?: { content?: unknown } }>; error?: { message?: unknown } };
    try {
      payload = JSON.parse(event.data) as typeof payload;
    } catch {
      throw new Error(`无法解析 SSE 数据：${event.data.slice(0, 200)}`);
    }
    if (payload.error) {
      throw new Error(typeof payload.error.message === "string" ? payload.error.message : "流式接口返回错误事件。");
    }
    const content = payload.choices?.[0]?.delta?.content;
    if (typeof content === "string" && content) {
      onDelta(content);
    }
    return false;
  }
}
