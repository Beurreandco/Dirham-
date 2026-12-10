/** Export, import and erase the whole studio. */

import { nowISO, today } from '../lib/dates';
import { inClaude, type Backend } from './backend';
import { boot, getBackend, getState, resetEngine, settle } from './store';

export interface Backup { app: 'sable'; version: 1; exportedAt: string; docs: Record<string, unknown>; }

const SUBS = ['workouts', 'diary', 'body', 'misc'] as const;

/** Read every stored document. `everything` also sweeps for documents the indexes do not mention. */
async function collect(b: Backend, everything: boolean): Promise<Record<string, unknown>> {
  const docs: Record<string, unknown> = {};
  const put = (p: string, d: unknown) => { if (d != null) docs[p] = d; };
  const grab = async (p: string) => { try { put(p, await b.get(p)); } catch (e) { if (!everything) throw e; } };
  const grabList = async (col: string, optional = false) => {
    try { const l = await b.list(col); l.forEach(d => put(`${col}/${d.id}`, d.data)); return l; } catch (e) { if (optional || everything) return []; throw e; }
  };
  await Promise.all(['meta/settings', 'meta/activity', 'meta/chats', 'library/exercises', 'library/foods'].map(grab));
  const [clients] = await Promise.all([grabList('clients'), grabList('templates'), grabList('programs'), grabList('mealplans')]);
  const months = await grabList('calendar', true);
  if (!months.length) await Promise.all(Object.keys(getState().calendar).map(m => grab(`calendar/${m}`)));
  const chatIds = Object.keys((docs['meta/chats'] as { items?: Record<string, unknown> } | undefined)?.items ?? {});
  await Promise.all(chatIds.map(id => grab(`chats/${id}`)));
  for (const c of clients) {
    const idx = (c.data?.idx ?? {}) as { w?: string[]; d?: string[]; b?: string[] };
    const paths = new Set<string>([
      ...(idx.w ?? []).map(m => `workouts/${m}`), ...(idx.d ?? []).map(m => `diary/${m}`), ...(idx.b ?? []).map(y => `body/${y}`),
      'misc/notes', 'misc/records', 'misc/plan', 'misc/mealplan',
    ]);
    if (everything) {
      paths.add('misc/draft');
      for (const sub of SUBS) { try { (await b.list(`clients/${c.id}/${sub}`)).forEach(d => paths.add(`${sub}/${d.id}`)); } catch { /* the index covers the rest */ } }
    }
    await Promise.all(Array.from(paths).map(p => grab(`clients/${c.id}/${p}`)));
  }
  return docs;
}

export async function exportBackup(): Promise<Backup> {
  const b = getBackend();
  if (!b) throw new Error('Storage is not ready.');
  await settle();
  return { app: 'sable', version: 1, exportedAt: nowISO(), docs: await collect(b, false) };
}

const PATH = /^[a-z]+(\/[A-Za-z0-9_.~:@+-]+)+$/;

export function parseBackup(text: string): Backup {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('That file is not a Sable backup (it is not valid JSON).'); }
  const b = data as Partial<Backup> | null;
  if (!b || b.app !== 'sable' || typeof b.docs !== 'object' || !b.docs) throw new Error('That file is not a Sable backup.');
  for (const [path, doc] of Object.entries(b.docs)) {
    if (!PATH.test(path) || path.split('/').length % 2 !== 0) throw new Error(`The backup holds an entry the app does not recognise (${path.slice(0, 60)}).`);
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('The backup is damaged.');
  }
  if (!b.docs['meta/settings']) throw new Error('The backup has no studio settings in it.');
  return b as Backup;
}

function photoRefs(docs: Record<string, unknown>): string[] {
  const refs: string[] = [];
  for (const [path, doc] of Object.entries(docs)) {
    const d = doc as any;
    if (/^clients\/[^/]+$/.test(path) && d.photo) refs.push(d.photo);
    if (/^clients\/[^/]+\/body\//.test(path)) for (const e of Object.values<any>(d.items ?? {})) for (const ph of e.photos ?? []) if (ph?.ref) refs.push(ph.ref);
  }
  return refs;
}

/** Delete every document (and every photo) in the studio. */
export async function eraseEverything(): Promise<void> {
  const b = getBackend();
  if (!b) throw new Error('Storage is not ready.');
  await settle(8000);
  const docs = await collect(b, true);
  if (b.files) await Promise.all(photoRefs(docs).map(r => b.files!.remove(r).catch(() => {})));
  await Promise.all(Object.keys(docs).filter(p => p !== 'meta/settings').map(p => b.remove(p)));
  await b.remove('meta/settings');
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('sable.draft.')) localStorage.removeItem(k); } catch { /* optional */ }
  resetEngine();
  await boot();
}

/** Replace the studio with the contents of a backup. Photos are not part of a backup. */
export async function importBackup(backup: Backup): Promise<number> {
  const b = getBackend();
  if (!b) throw new Error('Storage is not ready.');
  await settle(8000);
  const old = await collect(b, true);
  const incoming = Object.entries(backup.docs);
  await Promise.all(Object.keys(old).filter(p => !(p in backup.docs)).map(p => b.remove(p)));
  let n = 0;
  await Promise.all(incoming.filter(([p]) => p !== 'meta/settings').map(async ([p, d]) => { await b.set(p, d); n++; }));
  await b.set('meta/settings', backup.docs['meta/settings']);
  resetEngine();
  await boot();
  return n + 1;
}

export type SaveOutcome = 'saved' | 'declined' | 'unavailable';

/** Hand a generated file to the person: Claude's save prompt inside Claude, a normal download elsewhere. */
export async function saveFile(filename: string, data: string | Blob, mime = 'application/octet-stream'): Promise<SaveOutcome> {
  if (inClaude()) {
    const downloads = await window.claude!.use('downloads').catch(() => null);
    if (!downloads) return 'unavailable';
    try { await downloads.save({ filename, data }); return 'saved'; } catch (e) {
      return (e as { code?: string } | null)?.code === 'declined' ? 'declined' : 'unavailable';
    }
  }
  try {
    const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return 'saved';
  } catch { return 'unavailable'; }
}

export const backupFilename = (): string => `sable-backup-${today()}.json`;
