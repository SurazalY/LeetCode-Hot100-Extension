import * as vscode from "vscode";
import { SidebarProvider } from "./sidebarProvider";

export function activate(context: vscode.ExtensionContext): void {
  const provider = new SidebarProvider(context);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(SidebarProvider.viewId, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand("hot100Ai.focus", () => provider.reveal("detail")),
    vscode.commands.registerCommand("hot100Ai.runSamples", async () => {
      try {
        await provider.runManual();
      } catch (error) {
        void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      }
    }),
    vscode.commands.registerCommand("hot100Ai.review", async () => {
      try {
        await provider.startReview();
      } catch (error) {
        void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      }
    }),
    vscode.commands.registerCommand("hot100Ai.openSettings", () => provider.reveal("settings")),
  );
}

export function deactivate(): void {}
