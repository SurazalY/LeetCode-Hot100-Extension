import path from "node:path";
import { runTests } from "@vscode/test-electron";

async function main(): Promise<void> {
  const extensionDevelopmentPath = path.resolve(__dirname, "../");
  const extensionTestsPath = path.resolve(__dirname, "suite", "index");
  const fixturePath = path.resolve(extensionDevelopmentPath, "test", "integration", "fixture");
  const executableArgument = process.argv.slice(2).join(" ");
  const vscodeExecutablePath = executableArgument || process.env.HOT100_VSCODE_EXECUTABLE_PATH;
  await runTests({
    extensionDevelopmentPath,
    extensionTestsPath,
    launchArgs: [fixturePath, "--disable-extensions"],
    ...(vscodeExecutablePath ? { vscodeExecutablePath } : {}),
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
