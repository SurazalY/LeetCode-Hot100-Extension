import { randomUUID } from "node:crypto";
import * as vscode from "vscode";
import { requireExactlyOne } from "./fileSelection";
import { runProcessCase } from "./processRunner";
import type { ExecutionResult, ProblemTestCase } from "./types";

const EXCLUDE_GLOB = "**/{.git,node_modules,.venv,venv,__pycache__,dist,out}/**";

export interface AnswerSnapshot {
  code: string;
  sourceFile: string;
  workspaceFolder: vscode.WorkspaceFolder;
}

export interface RunSnapshotResult extends AnswerSnapshot {
  executionResults: ExecutionResult[];
}

export class PythonRunner {
  public constructor(private readonly context: vscode.ExtensionContext) {}

  public async readAnswerSnapshot(): Promise<AnswerSnapshot> {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length !== 1) {
      throw new Error("请打开且只打开一个本地工作区文件夹。");
    }
    const workspaceFolder = folders[0];
    if (!workspaceFolder || workspaceFolder.uri.scheme !== "file") {
      throw new Error("当前工作区不是本地文件工作区，无法执行 Python。");
    }
    const files = await vscode.workspace.findFiles("**/*.py", EXCLUDE_GLOB, 2);
    const uri = requireExactlyOne(files, "Python 文件");
    const openDocument = vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString());
    const document = openDocument ?? (await vscode.workspace.openTextDocument(uri));
    return {
      code: document.getText(),
      sourceFile: vscode.workspace.asRelativePath(uri, false),
      workspaceFolder,
    };
  }

  public async runCurrentAnswer(
    testCases: ProblemTestCase[],
    pythonCommand: string,
    onProgress?: (completed: number, total: number) => void,
  ): Promise<RunSnapshotResult> {
    const snapshot = await this.readAnswerSnapshot();
    if (!this.context.storageUri || this.context.storageUri.scheme !== "file") {
      throw new Error("扩展无法创建本地代码快照目录。");
    }
    await vscode.workspace.fs.createDirectory(this.context.storageUri);
    const snapshotUri = vscode.Uri.joinPath(this.context.storageUri, `answer-${randomUUID()}.py`);
    await vscode.workspace.fs.writeFile(snapshotUri, Buffer.from(snapshot.code, "utf8"));

    const executionResults: ExecutionResult[] = [];
    try {
      for (const testCase of testCases) {
        const result = await runProcessCase(
          pythonCommand,
          snapshotUri.fsPath,
          snapshot.workspaceFolder.uri.fsPath,
          testCase,
        );
        executionResults.push(result);
        onProgress?.(executionResults.length, testCases.length);
      }
    } finally {
      await vscode.workspace.fs.delete(snapshotUri, { useTrash: false });
    }
    return { ...snapshot, executionResults };
  }

}
