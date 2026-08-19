import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { OpenAIClient, SseParser } from "../../src/openAIClient";

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server did not bind");
  return `http://127.0.0.1:${address.port}/v1`;
}

describe("SseParser", () => {
  it("parses events split across arbitrary chunks", () => {
    const parser = new SseParser();
    expect(parser.feed("data: {\"choices\":[{\"del")).toEqual([]);
    expect(parser.feed("ta\":{\"content\":\"你\"}}]}\r\n\r\n")).toEqual([
      { data: '{"choices":[{"delta":{"content":"你"}}]}' },
    ]);
    expect(parser.feed("data: [DONE]\n\n")).toEqual([{ data: "[DONE]" }]);
  });
});

describe("OpenAIClient", () => {
  it("loads model IDs from an OpenAI-compatible endpoint", async () => {
    const baseUrl = await listen(createServer((request, response) => {
      expect(request.headers.authorization).toBe("Bearer test-key");
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: [{ id: "model-b" }, { id: "model-a" }, { id: "model-a" }] }));
    }));
    const client = new OpenAIClient();
    await expect(client.listModels("test-key", baseUrl)).resolves.toEqual(["model-a", "model-b"]);
  });

  it("streams Chat Completions deltas until DONE", async () => {
    const baseUrl = await listen(createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        expect(JSON.parse(body)).toMatchObject({ model: "demo", stream: true });
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write('data: {"choices":[{"delta":{"content":"正确"}}]}\n\n');
        response.write('data: {"choices":[{"delta":{"content":"。"}}]}\n\n');
        response.end("data: [DONE]\n\n");
      });
    }));
    const deltas: string[] = [];
    const client = new OpenAIClient();
    await client.streamChat(
      { apiKey: "test-key", baseUrl, model: "demo", pythonCommand: "python" },
      [{ role: "user", content: "review" }],
      (delta) => deltas.push(delta),
    );
    expect(deltas.join("")).toBe("正确。");
  });

  it("rejects a stream that ends without DONE", async () => {
    const baseUrl = await listen(createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n');
    }));
    const client = new OpenAIClient();
    await expect(client.streamChat(
      { apiKey: "test-key", baseUrl, model: "demo", pythonCommand: "python" },
      [{ role: "user", content: "review" }],
      () => undefined,
    )).rejects.toThrow("[DONE]");
  });

  it("allows empty apiKey for local endpoint", async () => {
    const baseUrl = await listen(createServer((request, response) => {
      expect(request.headers.authorization).toBe("Bearer local");
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: [{ id: "local-model" }] }));
    }));
    const client = new OpenAIClient();
    await expect(client.listModels("", baseUrl)).resolves.toEqual(["local-model"]);
  });

  it("requires apiKey for non-local endpoints", async () => {
    const client = new OpenAIClient();
    await expect(client.listModels("", "https://api.deepseek.com/v1")).rejects.toThrow("云端 API 请先配置 API Key");
  });

  it("provides friendly error when local server is unreachable", async () => {
    const client = new OpenAIClient();
    await expect(client.listModels("", "http://127.0.0.1:59999/v1")).rejects.toThrow("无法连接到本地服务");
  });
});

