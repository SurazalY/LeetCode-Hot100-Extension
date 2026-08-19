import { describe, expect, it } from "vitest";
import { SettingsStore } from "../../src/settingsStore";
import { StateStore } from "../../src/stateStore";
import type { ReviewSession } from "../../src/types";

class MemoryMemento {
  private readonly values = new Map<string, unknown>();
  public keys(): readonly string[] { return [...this.values.keys()]; }
  public get<T>(key: string, defaultValue?: T): T | undefined {
    return (this.values.has(key) ? this.values.get(key) : defaultValue) as T | undefined;
  }
  public async update(key: string, value: unknown): Promise<void> { this.values.set(key, structuredClone(value)); }
}

function session(id: string, order: number): ReviewSession {
  return {
    id,
    problemOrder: order,
    createdAt: "2026-08-03T00:00:00.000Z",
    model: "demo",
    codeSnapshot: "print(1)",
    sourceFile: "answer.py",
    executionResults: [],
    messages: [],
  };
}

describe("state persistence", () => {
  it("keeps multiple review sessions per problem and restores selection", async () => {
    const memento = new MemoryMemento();
    const store = new StateStore(memento);
    await store.addSession(session("first", 1));
    await store.addSession(session("second", 1));
    await store.selectSession(1, "first");
    const restored = new StateStore(memento);
    expect(restored.getSessions(1).map((item) => item.id)).toEqual(["first", "second"]);
    expect(restored.getSelectedSession(1)?.id).toBe("first");
  });

  it("stores normalized global settings", async () => {
    const memento = new MemoryMemento();
    const store = new SettingsStore(memento);
    const saved = await store.save({
      apiKey: " key ",
      baseUrl: "https://example.com/v1///",
      model: " model-id ",
      pythonCommand: " python3 ",
    });
    expect(saved).toEqual({
      apiKey: "key",
      baseUrl: "https://example.com/v1",
      model: "model-id",
      pythonCommand: "python3",
    });
    expect(new SettingsStore(memento).get()).toEqual(saved);
  });
});
