/** A way for any screen to open the assistant already pointed at a client, optionally with a question typed in. */

import { navigate } from '../store/store';

export interface AssistantSeed { clientId?: string | null; prompt?: string; }

let pending: AssistantSeed | null = null;

export function openAssistant(seed: AssistantSeed = {}): void {
  pending = seed;
  navigate({ page: 'assistant' });
}

/** Read the waiting seed once. */
export function takeSeed(): AssistantSeed | null {
  const s = pending;
  pending = null;
  return s;
}
