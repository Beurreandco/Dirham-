/** PLACEHOLDER — replaced by the real progress tab. */
import type { BodyEntry, Client } from '../store/types';
import { toast } from '../ui/overlays';
export function ClientProgress({ client }: { client: Client }) { return <p class="muted">Progress for {client.name}</p>; }
export function openCheckIn(_client: Client, _entry?: BodyEntry): void { toast('Coming together…'); }
