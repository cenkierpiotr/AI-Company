// Kontrakt silnika Studio: deterministyczna oś zdarzeń (czas w ms od startu scenariusza), bez Date.now.
export type Role = 'ksiegowosc' | 'sprzedaz' | 'obsluga' | 'compliance' | 'it' | 'zarzad' | 'zakupy' | 'finanse' | 'hr' | 'marketing' | 'logistyka' | 'prawny' | 'audytor' | 'zewnetrzny';
export type AgentStatus = 'idle' | 'thinking' | 'working' | 'waiting_human' | 'done' | 'error';

export interface AgentDef {
  id: string;
  name: string; // np. "Agent Księgowości Ola"
  role: Role;
  emoji: string;
}

export type StudioEvent =
  | { t: number; type: 'status'; agent: string; status: AgentStatus; note?: string }
  | { t: number; type: 'message'; from: string; to: string; text: string; channel: 'nats' | 'email' | 'sms' | 'human' }
  | { t: number; type: 'tool'; agent: string; tool: string; args: string; result?: string; durationMs: number }
  | { t: number; type: 'draft'; agent: string; title: string; body: string; typingMsPerChar: number }
  | { t: number; type: 'approval'; agent: string; human: string; decision: 'approved' | 'rejected'; note?: string }
  | { t: number; type: 'metric'; key: string; value: number }
  | { t: number; type: 'caption'; text: string };

export interface Scenario {
  id: string;
  title: string;
  durationMs: number;
  agents: AgentDef[];
  events: StudioEvent[]; // posortowane rosnąco po t
}

export interface StudioState {
  now: number;
  agents: Record<string, { def: AgentDef; status: AgentStatus; note?: string; lastTool?: string }>;
  messages: Array<Extract<StudioEvent, { type: 'message' }>>;
  tools: Array<Extract<StudioEvent, { type: 'tool' }>>;
  draft?: { agent: string; title: string; shown: string; full: string };
  approvals: Array<Extract<StudioEvent, { type: 'approval' }>>;
  metrics: Record<string, number>;
  caption?: string;
}
