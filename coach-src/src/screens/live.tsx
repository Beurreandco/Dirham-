/** PLACEHOLDER — replaced by the real live-session screen. */
import type { ISODate } from '../lib/dates';
import { goBack } from '../store/store';
import type { PlanDay, Session, WorkoutItem, WorkoutTemplate } from '../store/types';
import { Button } from '../ui/kit';
import { toast } from '../ui/overlays';

export interface StartOptions { planDay?: PlanDay; template?: WorkoutTemplate; session?: Session; items?: WorkoutItem[]; name?: string; date?: ISODate; }
export function startSession(_clientId: string, _opts: StartOptions = {}): void { toast('Coming together…'); }
export function LiveSession({ clientId }: { clientId: string }) {
  return <div class="page"><p class="muted">Live session</p><Button onClick={() => goBack({ page: 'client', id: clientId })}>Back</Button></div>;
}
