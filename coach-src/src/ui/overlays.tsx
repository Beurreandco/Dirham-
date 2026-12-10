/**
 * Sheets, confirm dialogs, action menus and toasts.
 *
 *   openSheet(ctl => <MyForm close={ctl.close} />)            // resolves with whatever close() is given
 *   if (await confirm({ title: 'Delete this workout?', danger: true })) …
 *   toast('Saved')
 *   menu({ title: 'Layla', items: [{ label: 'Edit', icon: <Pencil />, run }] })
 *
 * The page never uses alert/confirm/prompt: they do not exist inside Claude.
 */

import type { ComponentChildren, VNode } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { X } from 'lucide-preact';
import { Button, IconBtn, cx } from './kit';

export interface SheetControl<R = unknown> { close: (result?: R) => void; }
interface SheetEntry { id: number; render: (ctl: SheetControl<any>) => VNode; tall?: boolean; wide?: boolean; sticky?: boolean; resolve: (r: any) => void; }
interface DialogEntry { id: number; title: string; body?: ComponentChildren; confirm: string; cancel: string | null; danger?: boolean; resolve: (ok: boolean) => void; }
interface ToastEntry { id: number; text: string; tone?: 'bad'; action?: { label: string; run: () => void }; }

let sheets: SheetEntry[] = [];
let dialogs: DialogEntry[] = [];
let toasts: ToastEntry[] = [];
let seq = 1;
const subs = new Set<() => void>();
const emit = () => subs.forEach(f => f());

/**
 * Open a sheet. `tall` fills the height (editors, pickers); `wide` gives room on desktop;
 * `sticky` stops a tap outside or Escape from closing it (use for forms with unsaved input).
 */
export function openSheet<R = unknown>(render: (ctl: SheetControl<R>) => VNode, opts: { tall?: boolean; wide?: boolean; sticky?: boolean } = {}): Promise<R | undefined> {
  return new Promise(resolve => {
    sheets = [...sheets, { id: seq++, render, resolve, ...opts }];
    emit();
  });
}

function closeSheet(id: number, result?: unknown): void {
  const s = sheets.find(x => x.id === id);
  if (!s) return;
  sheets = sheets.filter(x => x.id !== id);
  s.resolve(result);
  emit();
}

export function closeAllSheets(): void {
  const open = sheets;
  sheets = [];
  open.forEach(s => s.resolve(undefined));
  emit();
}

export function confirm(opts: { title: string; body?: ComponentChildren; confirm?: string; cancel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise(resolve => {
    dialogs = [...dialogs, { id: seq++, title: opts.title, body: opts.body, confirm: opts.confirm ?? (opts.danger ? 'Delete' : 'OK'), cancel: opts.cancel ?? 'Cancel', danger: opts.danger, resolve }];
    emit();
  });
}

/** A message with a single button. */
export function notice(title: string, body?: ComponentChildren): Promise<boolean> {
  return new Promise(resolve => {
    dialogs = [...dialogs, { id: seq++, title, body, confirm: 'OK', cancel: null, resolve }];
    emit();
  });
}

export function toast(text: string, opts: { tone?: 'bad'; action?: { label: string; run: () => void }; ms?: number } = {}): void {
  const id = seq++;
  toasts = [...toasts.slice(-2), { id, text, tone: opts.tone, action: opts.action }];
  emit();
  setTimeout(() => { toasts = toasts.filter(t => t.id !== id); emit(); }, opts.ms ?? (opts.action ? 6000 : opts.tone === 'bad' ? 5000 : 2600));
}

export interface MenuItem { label: string; icon?: ComponentChildren; danger?: boolean; hint?: string; run: () => void; }

export function menu(opts: { title?: string; items: (MenuItem | null | false | undefined)[] }): void {
  void openSheet(ctl => (
    <SheetFrame title={opts.title ?? 'Options'} onClose={() => ctl.close()}>
      <div class="menu-list">
        {opts.items.filter((i): i is MenuItem => !!i).map(i => (
          <button key={i.label} type="button" class={cx('menu-item', i.danger && 'menu-item--danger')} onClick={() => { ctl.close(); i.run(); }}>
            {i.icon}
            <span class="grow">{i.label}</span>
            {i.hint ? <span class="t-small faint">{i.hint}</span> : null}
          </button>
        ))}
      </div>
    </SheetFrame>
  ));
}

/** The standard inside of a sheet: a title bar, a scrolling body and an optional pinned footer. */
export function SheetFrame({ title, eyebrow, onClose, children, foot, headEnd, bodyClass }:
  { title: string; eyebrow?: string; onClose: () => void; children: ComponentChildren; foot?: ComponentChildren; headEnd?: ComponentChildren; bodyClass?: string }) {
  return (
    <>
      <div class="sheet__handle" aria-hidden="true" />
      <div class="sheet__head">
        <div class="grow" style={{ minWidth: 0 }}>
          {eyebrow ? <div class="eyebrow" style={{ marginBottom: 4 }}>{eyebrow}</div> : null}
          <h2 class="display t-h3">{title}</h2>
        </div>
        {headEnd}
        <IconBtn label="Close" variant="soft" onClick={onClose}><X size={20} /></IconBtn>
      </div>
      <div class={cx('sheet__body', bodyClass)}>{children}</div>
      {foot ? <div class="sheet__foot">{foot}</div> : null}
    </>
  );
}

function SheetHost({ entry, top }: { entry: SheetEntry; top: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const ctl = useRef<SheetControl>({ close: (r?: unknown) => closeSheet(entry.id, r) }).current;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    return () => { try { prev?.focus?.({ preventScroll: true }); } catch { /* gone */ } };
  }, []);
  return (
    <div class="sheet-root" style={{ zIndex: 100 + entry.id % 1000 }} aria-hidden={top ? undefined : 'true'}>
      <div class="sheet-scrim" onClick={() => { if (!entry.sticky) ctl.close(); }} />
      <div ref={ref} class={cx('sheet', entry.tall && 'sheet--tall', entry.wide && 'sheet--wide')} role="dialog" aria-modal="true" tabIndex={-1}
        onKeyDown={e => { if (e.key === 'Escape' && !entry.sticky) { e.stopPropagation(); ctl.close(); } }}>
        {entry.render(ctl)}
      </div>
    </div>
  );
}

function DialogHost({ d }: { d: DialogEntry }) {
  const ref = useRef<HTMLDivElement>(null);
  const done = (ok: boolean) => { dialogs = dialogs.filter(x => x.id !== d.id); d.resolve(ok); emit(); };
  useEffect(() => { ref.current?.querySelector<HTMLButtonElement>('[data-autofocus]')?.focus(); }, []);
  return (
    <div class="dialog-root" onKeyDown={e => { if (e.key === 'Escape') done(false); }}>
      <div class="sheet-scrim" onClick={() => done(false)} />
      <div ref={ref} class="dialog" role="alertdialog" aria-modal="true" aria-label={d.title}>
        <h2 class="display t-h3">{d.title}</h2>
        {d.body ? <div class="muted t-small">{d.body}</div> : null}
        <div class="dialog__actions">
          {d.cancel ? <Button variant="secondary" onClick={() => done(false)}>{d.cancel}</Button> : null}
          <Button variant={d.danger ? 'danger-fill' : 'primary'} data-autofocus onClick={() => done(true)}>{d.confirm}</Button>
        </div>
      </div>
    </div>
  );
}

/** Mount once, at the root of the app. */
export function Overlays() {
  const [, bump] = useState(0);
  useEffect(() => { const f = () => bump(n => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return (
    <>
      {sheets.map((s, i) => <SheetHost key={s.id} entry={s} top={i === sheets.length - 1 && !dialogs.length} />)}
      {dialogs.map(d => <DialogHost key={d.id} d={d} />)}
      <div class="toasts" aria-live="polite">
        {toasts.map(t => (
          <div key={t.id} class={cx('toast', t.tone && `toast--${t.tone}`)} role="status">
            <span>{t.text}</span>
            {t.action ? <button type="button" onClick={() => { t.action!.run(); toasts = toasts.filter(x => x.id !== t.id); emit(); }}>{t.action.label}</button> : null}
          </div>
        ))}
      </div>
    </>
  );
}

export const hasOpenSheet = (): boolean => sheets.length > 0;
