import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runProcessCase } from "../../src/processRunner";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function script(contents: string): Promise<{ file: string; directory: string }> {
  const directory = await mkdtemp(path.join(tmpdir(), "hot100-runner-"));
  tempDirs.push(directory);
  const file = path.join(directory, "answer.js");
  await writeFile(file, contents, "utf8");
  return { file, directory };
}

const testCase = {
  id: "001-n1",
  kind: "normal" as const,
  input: "hello\n",
  expectedOutput: "HELLO\n",
  rationale: "echo",
};

describe("runProcessCase", () => {
  it("captures stdin, stdout, stderr, exit code and duration", async () => {
    const target = await script(`
      let value = "";
      process.stdin.on("data", chunk => value += chunk);
      process.stdin.on("end", () => { process.stderr.write("note"); process.stdout.write(value.toUpperCase()); });
    `);
    const result = await runProcessCase(process.execPath, target.file, target.directory, testCase);
    expect(result.actualOutput).toBe("HELLO\n");
    expect(result.stderr).toBe("note");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
  });

  it("terminates a process after the configured timeout", async () => {
    const target = await script("setInterval(() => {}, 1000);");
    const result = await runProcessCase(process.execPath, target.file, target.directory, testCase, {
      timeoutMs: 50,
      outputLimitBytes: 1024,
    });
    expect(result.timedOut).toBe(true);
  });

  it("terminates and marks output that exceeds the limit", async () => {
    const target = await script("process.stdout.write('x'.repeat(4096));");
    const result = await runProcessCase(process.execPath, target.file, target.directory, testCase, {
      timeoutMs: 1000,
      outputLimitBytes: 64,
    });
    expect(result.outputLimitExceeded).toBe(true);
    expect(Buffer.byteLength(result.actualOutput)).toBe(64);
  });
});
