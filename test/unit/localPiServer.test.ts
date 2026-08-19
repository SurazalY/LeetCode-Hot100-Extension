import { afterEach, describe, expect, it } from "vitest";
import { LocalPiServer } from "../../src/localPiServer";

let serverInstance: LocalPiServer | undefined;

afterEach(async () => {
  if (serverInstance) {
    await serverInstance.stop();
    serverInstance = undefined;
  }
});

describe("LocalPiServer", () => {
  it("initializes with default status", () => {
    const pi = new LocalPiServer();
    serverInstance = pi;
    const status = pi.getStatus();
    expect(status.running).toBe(false);
    expect(status.port).toBe(8000);
    expect(status.url).toBe("http://127.0.0.1:8000/v1");
  });

  it("starts and responds to health and models endpoint", async () => {
    const pi = new LocalPiServer();
    serverInstance = pi;
    const status = await pi.start(0);
    expect(status.running).toBe(true);
    expect(status.port).toBeGreaterThan(0);

    const healthRes = await fetch(`http://127.0.0.1:${status.port}/v1/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = await healthRes.json() as { status?: string };
    expect(healthJson.status).toBe("ok");

    const modelsRes = await fetch(`http://127.0.0.1:${status.port}/v1/models`);
    expect(modelsRes.status).toBe(200);
    const modelsJson = await modelsRes.json() as { data?: Array<{ id?: string }> };
    expect(Array.isArray(modelsJson.data)).toBe(true);
    expect(modelsJson.data?.length).toBeGreaterThan(0);

    await pi.stop();
    expect(pi.getStatus().running).toBe(false);
  });
});
