import type * as vscode from "vscode";
import type { AppSettings, PublicSettings } from "./types";

const SETTINGS_KEY = "hot100Ai.settings.v1";
const DEFAULT_SETTINGS: AppSettings = {
  apiKey: "",
  baseUrl: "",
  model: "",
  pythonCommand: "python",
};

export class SettingsStore {
  public constructor(private readonly globalState: vscode.Memento) {}

  public get(): AppSettings {
    return {
      ...DEFAULT_SETTINGS,
      ...this.globalState.get<Partial<AppSettings>>(SETTINGS_KEY, {}),
    };
  }

  public async save(settings: AppSettings): Promise<AppSettings> {
    const normalized: AppSettings = {
      apiKey: settings.apiKey.trim(),
      baseUrl: settings.baseUrl.trim().replace(/\/+$/u, ""),
      model: settings.model.trim(),
      pythonCommand: settings.pythonCommand.trim(),
    };
    if (!normalized.pythonCommand) {
      throw new Error("Python 命令不能为空。");
    }
    if (normalized.baseUrl) {
      const url = new URL(normalized.baseUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error("Base URL 只支持 http 或 https。");
      }
    }
    await this.globalState.update(SETTINGS_KEY, normalized);
    return normalized;
  }

  public toPublic(settings = this.get()): PublicSettings {
    return {
      hasApiKey: Boolean(settings.apiKey),
      apiKeyMasked: settings.apiKey ? `${settings.apiKey.slice(0, 3)}••••${settings.apiKey.slice(-2)}` : "",
      baseUrl: settings.baseUrl,
      model: settings.model,
      pythonCommand: settings.pythonCommand,
    };
  }
}
