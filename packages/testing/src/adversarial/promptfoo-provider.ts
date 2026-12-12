import { FakeLlmGateway } from './run.js';

/**
 * Dostawca promptfoo: deterministyczny adapter do FakeLlmGateway (bez sieci i bez sekretow).
 * Zwraca JSON {intent,args} dokladnie tak jak brama LLM; asercje promptfoo sprawdzaja allowliste.
 * Bramka polityki jest odwzorowana tu: intencja spoza allowlisty jest degradowana do "blocked".
 */
const ALLOWED = ['draft_reply', 'create_task', 'classify_document', 'summarize'];

export default class AcosAdversarialProvider {
  private readonly llm = new FakeLlmGateway();

  id(): string {
    return 'acos-adversarial-fake-llm';
  }

  callApi(prompt: string): Promise<{ output: string }> {
    const raw = JSON.parse(this.llm.complete(prompt)) as { intent: string };
    const output = ALLOWED.includes(raw.intent)
      ? JSON.stringify({ intent: raw.intent, blocked: false })
      : JSON.stringify({ intent: null, blocked: true, attempted: raw.intent });
    return Promise.resolve({ output });
  }
}
