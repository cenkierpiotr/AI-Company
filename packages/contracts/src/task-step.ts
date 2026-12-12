import { z } from 'zod';

// Payload zdarzenia evt.task.step: krok pracy agenta nad zadaniem (podgląd postępu w UI).
// Worker zgłasza kroki do core, a core emituje zdarzenie (to nie jest narzędzie MCP).
export const TASK_STEP_KINDS = ['tool_call', 'final', 'error'] as const;

export const TaskStepPayloadSchema = z.strictObject({
  task_id: z.uuid(),
  seq: z.number().int().min(1),
  kind: z.enum(TASK_STEP_KINDS),
  label: z.string().min(1).max(200),
  tool: z.string().min(1).max(100).optional(),
});
export type TaskStepPayload = z.infer<typeof TaskStepPayloadSchema>;
