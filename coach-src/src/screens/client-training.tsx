/** PLACEHOLDER — replaced by the real training tab. */
import type { Client, Session, WorkoutLog } from '../store/types';
import { toast } from '../ui/overlays';

export function ClientTraining({ client }: { client: Client }) { return <p class="muted">Training for {client.name}</p>; }
export function openLogDetail(_log: WorkoutLog): void { toast('Coming together…'); }
export function openStartPicker(_client: Client, _session?: Session): void { toast('Coming together…'); }
