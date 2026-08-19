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

function validateSettings(settings: AppSettings): URL {
  if (!settings.apiKey) {
    throw new Error("请先配置 API Key。");
  }
  if (!settings.baseUrl) {
    throw new Error("请先配置 Base URL。");
  }
  if (!settings.model) {
    throw new Error("请先选择或填写模型 ID。");
  }
  const url = new URL(settings.baseUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Base URL 只支持 http 或 https。");
  }
  return url;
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

async function responseError(response: Response): Promise<Error> {
  const text = (await response.text()).slice(0, 4_096);
  return new Error(`接口返回 HTTP ${response.status}${text ? `：${text}` : ""}`);
}

export class OpenAIClient {
  public async listModels(apiKey: string, baseUrl: string, external?: AbortSignal): Promise<string[]> {
    const settings: AppSettings = { apiKey: apiKey.trim(), baseUrl: baseUrl.trim().replace(/\/+$/u, ""), model: "placeholder", pythonCommand: "python" };
    validateSettings(settings);
    const timed = createTimedSignal(external, MODEL_TIMEOUT_MS);
    try {
      const response = await fetch(`${settings.baseUrl}/models`, {
        headers: { Authorization: `Bearer ${settings.apiKey}` },
        signal: timed.signal,
      });
      if (!response.ok) {
        throw await responseError(response);
      }
      const payload = await response.json() as { data?: Array<{ id?: unknown }> };
      if (!Array.isArray(payload.data)) {
        throw new Error("模型列表响应缺少 data 数组。");
      }
      return [...new Set(payload.data.map((item) => item.id).filter((id): id is string => typeof id === "string" && Boolean(id)))].sort();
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
    validateSettings(settings);
    const timed = createTimedSignal(external, REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${settings.baseUrl.replace(/\/+$/u, "")}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${settings.apiKey}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({ model: settings.model, messages, stream: true }),
        signal: timed.signal,
      });
      if (!response.ok) {
        throw await responseError(response);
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
