import type * as vscode from "vscode";
import type { ChatMessage, PersistedState, ReviewSession } from "./types";

const STATE_KEY = "hot100Ai.workspaceState.v1";

function createDefaultState(): PersistedState {
  return {
    selectedProblemOrder: 1,
    selectedSessionByProblem: {},
    sessionsByProblem: {},
  };
}

export class StateStore {
  private readonly state: PersistedState;

  public constructor(private readonly workspaceState: vscode.Memento) {
    this.state = {
      ...createDefaultState(),
      ...workspaceState.get<Partial<PersistedState>>(STATE_KEY, {}),
    };
  }

  public snapshot(): PersistedState {
    return structuredClone(this.state);
  }

  public getSelectedProblemOrder(): number {
    return this.state.selectedProblemOrder;
  }

  public async selectProblem(order: number): Promise<void> {
    this.state.selectedProblemOrder = order;
    await this.persist();
  }

  public getSessions(problemOrder: number): ReviewSession[] {
    return this.state.sessionsByProblem[String(problemOrder)] ?? [];
  }

  public getSelectedSession(problemOrder: number): ReviewSession | undefined {
    const sessions = this.getSessions(problemOrder);
    const selectedId = this.state.selectedSessionByProblem[String(problemOrder)];
    return sessions.find((session) => session.id === selectedId) ?? sessions.at(-1);
  }

  public async addSession(session: ReviewSession): Promise<void> {
    const key = String(session.problemOrder);
    const sessions = this.state.sessionsByProblem[key] ?? [];
    sessions.push(session);
    this.state.sessionsByProblem[key] = sessions;
    this.state.selectedSessionByProblem[key] = session.id;
    await this.persist();
  }

  public async selectSession(problemOrder: number, sessionId: string): Promise<void> {
    const exists = this.getSessions(problemOrder).some((session) => session.id === sessionId);
    if (!exists) {
      throw new Error("评审会话不存在。");
    }
    this.state.selectedSessionByProblem[String(problemOrder)] = sessionId;
    await this.persist();
  }

  public getSession(problemOrder: number, sessionId: string): ReviewSession {
    const session = this.getSessions(problemOrder).find((candidate) => candidate.id === sessionId);
    if (!session) {
      throw new Error("评审会话不存在。");
    }
    return session;
  }

  public async appendMessages(session: ReviewSession, messages: ChatMessage[]): Promise<void> {
    session.messages.push(...messages);
    await this.persist();
  }

  public async persist(): Promise<void> {
    await this.workspaceState.update(STATE_KEY, this.state);
  }
}
