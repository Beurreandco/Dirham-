/** PLACEHOLDER — replaced by the real calendar. */
import type { ISODate } from '../lib/dates';
import type { Session } from '../store/types';
import { toast } from '../ui/overlays';
export function CalendarScreen() { return <div class="page"><h1 class="display t-title">Calendar</h1></div>; }
export function openSessionSheet(_opts: { session?: Session; clientId?: string; date?: ISODate; time?: string } = {}): void { toast('Coming together…'); }
export function openSessionDetail(_session: Session): void { toast('Coming together…'); }
