import { spawn } from "node:child_process";
import path from "node:path";
import type { ExecutionResult, ProblemTestCase } from "./types";

export interface ProcessLimits {
  timeoutMs: number;
  outputLimitBytes: number;
}

export const DEFAULT_PROCESS_LIMITS: ProcessLimits = {
  timeoutMs: 5_000,
  outputLimitBytes: 256 * 1024,
};

function appendLimited(
  current: Buffer[],
  chunk: Buffer,
  state: { size: number; exceeded: boolean },
  outputLimitBytes: number,
): void {
  if (state.size >= outputLimitBytes) {
    state.exceeded = true;
    return;
  }
  const remaining = outputLimitBytes - state.size;
  const accepted = chunk.subarray(0, remaining);
  current.push(accepted);
  state.size += accepted.length;
  if (accepted.length < chunk.length) {
    state.exceeded = true;
  }
}

export function runProcessCase(
  command: string,
  snapshotPath: string,
  cwd: string,
  testCase: ProblemTestCase,
  limits: ProcessLimits = DEFAULT_PROCESS_LIMITS,
): Promise<ExecutionResult> {
  return new Promise((resolve) => {
    const startedAt = performance.now();
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const stdoutState = { size: 0, exceeded: false };
    const stderrState = { size: 0, exceeded: false };
    let timedOut = false;
    let settled = false;
    let launchError: string | undefined;
    let timer: NodeJS.Timeout | undefined;

    const finish = (exitCode: number | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
      }
      resolve({
        testCaseId: testCase.id,
        input: testCase.input,
        expectedOutput: testCase.expectedOutput,
        actualOutput: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
        exitCode,
        durationMs: Math.round(performance.now() - startedAt),
        timedOut,
        outputLimitExceeded: stdoutState.exceeded || stderrState.exceeded,
        launchError,
      });
    };

    const child = spawn(command, [snapshotPath], {
      cwd: path.resolve(cwd),
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });

    timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, limits.timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      appendLimited(stdout, chunk, stdoutState, limits.outputLimitBytes);
      if (stdoutState.exceeded) {
        child.kill();
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      appendLimited(stderr, chunk, stderrState, limits.outputLimitBytes);
      if (stderrState.exceeded) {
        child.kill();
      }
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      launchError = error.code === "ENOENT"
        ? `找不到 Python 命令：${command}`
        : error.message;
      finish(null);
    });
    child.on("close", (exitCode) => finish(exitCode));
    child.stdin.on("error", () => undefined);
    child.stdin.end(testCase.input, "utf8");
  });
}
