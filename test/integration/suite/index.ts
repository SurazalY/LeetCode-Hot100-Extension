import assert from "node:assert/strict";
import * as vscode from "vscode";

export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension("local.hot100-ai-practice");
  assert.ok(extension, "development extension was not discovered");
  await extension.activate();
  assert.equal(extension.isActive, true, "extension did not activate");

  const commands = await vscode.commands.getCommands(true);
  for (const command of [
    "hot100Ai.focus",
    "hot100Ai.runSamples",
    "hot100Ai.review",
    "hot100Ai.openSettings",
  ]) {
    assert.ok(commands.includes(command), `${command} was not registered`);
  }

  await vscode.commands.executeCommand("hot100Ai.focus");
  const commandsAfterReveal = await vscode.commands.getCommands(true);
  assert.ok(commandsAfterReveal.includes("hot100Ai.sidebar.focus"), "sidebar view command was not registered");
  console.log("Hot 100 AI Extension Host checks passed: activation, commands, sidebar.");
}
