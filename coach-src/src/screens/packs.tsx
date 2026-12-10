/** Session packs: what a client has bought, used and paid for. */

import { useState } from 'preact/hooks';
import { Trash2 } from 'lucide-preact';
import { today } from '../lib/dates';
import { fmtMoney, uid } from '../lib/util';
import { deletePack, savePack } from '../store/actions';
import { getState } from '../store/store';
import type { Client, Pack } from '../store/types';
import { Button, Chip, Field, NumInput, Stepper, Switch, TextArea, TextInput } from '../ui/kit';
import { SheetFrame, confirm, openSheet, toast } from '../ui/overlays';

const SIZES = [1, 5, 10, 20, 30];
const labelFor = (n: number) => (n === 1 ? 'Single session' : `${n} sessions`);

function PackForm({ client, pack, close }: { client: Client; pack?: Pack; close: () => void }) {
  const currency = getState().settings.currency;
  const [f, setF] = useState<Pack>(() => pack ?? { id: uid(8), label: labelFor(10), sessions: 10, used: 0, price: 0, paid: false, purchasedAt: today(), note: '' });
  const [autoLabel, setAutoLabel] = useState(!pack || pack.label === labelFor(pack.sessions));
  const set = (patch: Partial<Pack>) => setF(p => ({ ...p, ...patch }));
  const setSessions = (n: number) => set({ sessions: n, ...(autoLabel ? { label: labelFor(n) } : {}), used: Math.min(f.used, n) });

  const save = () => {
    if (f.sessions < 1) { toast('A pack needs at least one session', { tone: 'bad' }); return; }
    savePack(client.id, { ...f, label: f.label.trim() || labelFor(f.sessions), used: Math.min(f.used, f.sessions) });
    toast(pack ? 'Pack updated' : 'Pack added');
    close();
  };
  const remove = async () => {
    if (!pack) return;
    if (await confirm({ title: 'Delete this pack?', body: 'Sessions already charged to it will no longer count against any pack.', danger: true })) {
      deletePack(client.id, pack.id);
      close();
    }
  };

  return (
    <SheetFrame title={pack ? 'Edit pack' : 'New session pack'} eyebrow={client.name} onClose={close}
      foot={<>
        {pack ? <Button variant="danger" onClick={remove} aria-label="Delete pack"><Trash2 size={16} /></Button> : null}
        <Button variant="primary" block onClick={save}>{pack ? 'Save' : 'Add pack'}</Button>
      </>}>
      <div class="stack stack-16">
        <Field label="Sessions">
          <div class="stack stack-8">
            <div class="chips">
              {SIZES.map(n => <Chip key={n} pressed={f.sessions === n} onClick={() => setSessions(n)}>{n}</Chip>)}
            </div>
            <Stepper label="sessions" value={f.sessions} min={1} max={200} onChange={setSessions} />
          </div>
        </Field>
        <Field label="Name">
          <TextInput value={f.label} onInput={v => { setAutoLabel(false); set({ label: v }); }} maxLength={60} />
        </Field>
        <div class="form-grid">
          <Field label="Price" hint={f.price && f.sessions ? `${fmtMoney(f.price / f.sessions, currency)} a session` : undefined}>
            <NumInput value={f.price || null} onChange={v => set({ price: v ?? 0 })} suffix={currency} min={0} max={1_000_000} />
          </Field>
          <Field label="Bought on">
            <TextInput type="date" value={f.purchasedAt} onInput={v => set({ purchasedAt: v || today() })} max={today()} />
          </Field>
        </div>
        <div class="setting">
          <div class="setting__text"><span class="strong">Paid</span><span class="t-small muted">Unpaid packs show as a payment due.</span></div>
          <Switch label="Paid" checked={f.paid} onChange={v => set({ paid: v })} />
        </div>
        {pack ? (
          <Field label="Sessions used" hint="Completed sessions are counted for you. Adjust here only to correct a mistake.">
            <Stepper label="sessions used" value={f.used} min={0} max={f.sessions} onChange={v => set({ used: v })} />
          </Field>
        ) : null}
        <Field label="Note">
          <TextArea value={f.note ?? ''} onInput={v => set({ note: v })} rows={2} placeholder="Payment method, expiry, discount…" maxLength={400} />
        </Field>
      </div>
    </SheetFrame>
  );
}

export function openPackSheet(client: Client, pack?: Pack): void {
  void openSheet(ctl => <PackForm client={client} pack={pack} close={() => ctl.close()} />, { sticky: true });
}
