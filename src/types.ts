export type Difficulty = "easy" | "medium" | "hard";
export type TestCaseKind = "normal" | "edge";
export type ChatRole = "user" | "assistant";
export type MessageStatus = "streaming" | "complete" | "cancelled" | "failed";

export interface ProblemTestCase {
  id: string;
  kind: TestCaseKind;
  input: string;
  expectedOutput: string;
  rationale: string;
}

export interface ProblemExample {
  input: string;
  output: string;
  explanation?: string;
}

export interface Problem {
  order: number;
  leetcodeId: number;
  slug: string;
  title: string;
  titleEn?: string;
  difficulty: Difficulty;
  category: string;
  sourceUrl: string;
  statementMarkdown: string;
  constraints: string[];
  inputFormat: string;
  outputFormat: string;
  examples: ProblemExample[];
  testCases: ProblemTestCase[];
}

export interface ExecutionResult {
  testCaseId: string;
  input: string;
  expectedOutput: string;
  actualOutput: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  outputLimitExceeded: boolean;
  launchError?: string;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: string;
  status: MessageStatus;
  error?: string;
}

export interface ReviewSession {
  id: string;
  problemOrder: number;
  createdAt: string;
  model: string;
  codeSnapshot: string;
  sourceFile: string;
  executionResults: ExecutionResult[];
  messages: ChatMessage[];
}

export interface AppSettings {
  apiKey: string;
  baseUrl: string;
  model: string;
  pythonCommand: string;
}

export interface PersistedState {
  selectedProblemOrder: number;
  selectedSessionByProblem: Record<string, string>;
  sessionsByProblem: Record<string, ReviewSession[]>;
}

export interface PublicSettings {
  hasApiKey: boolean;
  apiKeyMasked: string;
  baseUrl: string;
  model: string;
  pythonCommand: string;
}

export interface LocalPiStatus {
  running: boolean;
  port: number;
  url: string;
  defaultModel: string;
}

export type WebviewRequest =
  | { type: "ready" }
  | { type: "selectProblem"; order: number }
  | { type: "runSamples" }
  | { type: "startReview" }
  | { type: "followUp"; content: string }
  | { type: "cancelRequest" }
  | { type: "loadModels"; apiKey: string; baseUrl: string }
  | { type: "saveSettings"; settings: AppSettings }
  | { type: "selectSession"; sessionId: string }
  | { type: "openSettings" }
  | { type: "showProblemList" }
  | { type: "startLocalPi"; port?: number }
  | { type: "stopLocalPi" };

export type HostMessage =
  | { type: "hydrate"; payload: unknown }
  | { type: "stateUpdated"; payload: unknown }
  | { type: "runStarted"; purpose: "manual" | "review" }
  | { type: "runProgress"; completed: number; total: number }
  | { type: "runFinished"; purpose: "manual" | "review"; results: ExecutionResult[] }
  | { type: "streamStarted"; sessionId: string; messageId: string }
  | { type: "streamDelta"; sessionId: string; messageId: string; delta: string }
  | { type: "streamFinished"; sessionId: string; messageId: string; status: MessageStatus; error?: string }
  | { type: "modelsLoaded"; models: string[] }
  | { type: "settingsSaved"; settings: PublicSettings }
  | { type: "navigate"; page: "list" | "detail" | "settings" }
  | { type: "localPiStatus"; status: LocalPiStatus; message?: string }
  | { type: "error"; operation: string; message: string };

