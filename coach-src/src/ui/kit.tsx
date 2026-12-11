/** Small building blocks shared by every screen. Markup here pairs with styles/kit.css. */

import type { ComponentChildren, JSX, RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Minus, Plus, Search, X } from 'lucide-preact';
import { photoUrl } from '../store/actions';
import { clamp, fmtNum, initials, num, signed } from '../lib/util';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

type Div = JSX.IntrinsicElements['div'];
type Btn = JSX.IntrinsicElements['button'];

// ---------- buttons ----------

export type ButtonVariant = 'primary' | 'secondary' | 'soft' | 'ghost' | 'danger' | 'danger-fill' | 'inverse' | 'inverse-line' | 'link';

export function Button({ variant = 'secondary', size, block, busy, class: cls, children, type, disabled, ...rest }:
  Omit<Btn, 'size'> & { variant?: ButtonVariant; size?: 'sm' | 'lg'; block?: boolean; busy?: boolean }) {
  return (
    <button type={type ?? 'button'} class={cx('btn', `btn--${variant}`, size && `btn--${size}`, block && 'btn--block', cls as string)} disabled={disabled || busy} {...rest}>
      {busy ? <span class={cx('spinner', (variant === 'primary' || variant === 'danger-fill') && 'spinner--inverse')} style={{ width: 16, height: 16 }} /> : null}
      {children}
    </button>
  );
}

export function IconBtn({ label, variant, size, class: cls, children, type, ...rest }:
  Omit<Btn, 'size' | 'label'> & { label: string; variant?: 'soft' | 'line' | 'fill' | 'inverse'; size?: 'sm' }) {
  return (
    <button type={type ?? 'button'} class={cx('iconbtn', variant && `iconbtn--${variant}`, size && `iconbtn--${size}`, cls as string)} aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

// ---------- forms ----------

/**
 * A label passes a tap on its text to the first control inside it. That is right for a text box
 * (it takes focus) and wrong for a row of buttons, where it would press the first one.
 */
function quietLabel(e: MouseEvent): void {
  const hit = e.target as HTMLElement | null;
  if (!hit || hit.closest('button, input, select, textarea, a')) return;
  const first = (e.currentTarget as HTMLElement).querySelector('button, input, select, textarea');
  if (first?.tagName === 'BUTTON') e.preventDefault();
}

export function Field({ label, hint, error, children, class: cls }: { label?: string; hint?: ComponentChildren; error?: string | null; children: ComponentChildren; class?: string }) {
  return (
    <label class={cx('field', cls)} onClick={quietLabel}>
      {label ? <span class="field__label">{label}</span> : null}
      {children}
      {error ? <span class="field__error" role="alert">{error}</span> : hint ? <span class="field__hint">{hint}</span> : null}
    </label>
  );
}

type InputBase = Omit<JSX.IntrinsicElements['input'], 'value' | 'onInput' | 'onChange' | 'size'>;

export function TextInput({ value, onInput, small, class: cls, ...rest }: InputBase & { value: string; onInput: (v: string) => void; small?: boolean }) {
  return <input class={cx('input', small && 'input--sm', cls as string)} value={value} onInput={e => onInput((e.currentTarget as HTMLInputElement).value)} {...(rest as object)} />;
}

/**
 * A number field that tolerates half-typed values ("12.", "") and only reports real numbers.
 * `value` is the committed number (or null); what the person is typing is kept locally.
 */
export function NumInput({ value, onChange, suffix, small, center, min, max, dp = 2, class: cls, placeholder, ...rest }:
  InputBase & { value: number | null | undefined; onChange: (v: number | null) => void; suffix?: string; small?: boolean; center?: boolean; min?: number; max?: number; dp?: number }) {
  const show = (v: number | null | undefined) => (v == null || Number.isNaN(v) ? '' : String(Math.round(v * Math.pow(10, dp)) / Math.pow(10, dp)));
  const [text, setText] = useState(show(value));
  // Follow the committed value when it changes from outside, without fighting what is being typed.
  useEffect(() => { if (num(text) !== (value ?? null)) setText(show(value)); }, [value]);
  const input = (
    <input
      class={cx('input', small && 'input--sm', center && 'input--center', cls as string)} type="text" inputMode="decimal" autoComplete="off" enterKeyHint="done"
      value={text} placeholder={placeholder}
      onFocus={e => (e.currentTarget as HTMLInputElement).select()}
      onBlur={() => setText(show(value))}
      onInput={e => {
        const raw = (e.currentTarget as HTMLInputElement).value.replace(',', '.').replace(/[^0-9.\-]/g, '');
        setText(raw);
        let v = num(raw);
        if (v != null) { if (min != null) v = Math.max(min, v); if (max != null) v = Math.min(max, v); }
        onChange(v);
      }}
      {...(rest as object)}
    />
  );
  if (!suffix) return input;
  return <span class="field__control field__control--suffix">{input}<span class="field__suffix">{suffix}</span></span>;
}

export function Select<T extends string>({ value, onChange, options, small, class: cls, ...rest }:
  Omit<JSX.IntrinsicElements['select'], 'value' | 'onChange' | 'size'> & { value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[]; small?: boolean }) {
  return (
    <select class={cx('select', small && 'select--sm', cls as string)} value={value} onChange={e => onChange((e.currentTarget as HTMLSelectElement).value as T)} {...(rest as object)}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

export function TextArea({ value, onInput, grow = true, class: cls, rows = 3, ...rest }:
  Omit<JSX.IntrinsicElements['textarea'], 'value' | 'onInput'> & { value: string; onInput: (v: string) => void; grow?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !grow) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight + 2, 360) + 'px';
  }, [value, grow]);
  return <textarea ref={ref} class={cx('textarea', cls as string)} rows={rows} value={value} onInput={e => onInput((e.currentTarget as HTMLTextAreaElement).value)} {...rest} />;
}

export function Stepper({ value, onChange, step = 1, min = 0, max = 9999, label, format }:
  { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; label: string; format?: (v: number) => string }) {
  const set = (v: number) => onChange(clamp(Math.round(v / step) * step, min, max));
  return (
    <div class="stepper" role="group" aria-label={label}>
      <button type="button" aria-label={`Less ${label}`} onClick={() => set(value - step)} disabled={value <= min}><Minus size={16} /></button>
      {format
        ? <span class="num center strong">{format(value)}</span>
        : <input inputMode="decimal" aria-label={label} value={String(value)} onInput={e => { const v = num((e.currentTarget as HTMLInputElement).value); if (v != null) onChange(clamp(v, min, max)); }} />}
      <button type="button" aria-label={`More ${label}`} onClick={() => set(value + step)} disabled={value >= max}><Plus size={16} /></button>
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" class="switch" aria-checked={checked ? 'true' : 'false'} aria-label={label} onClick={() => onChange(!checked)} />;
}

export function Seg<T extends string>({ value, onChange, options, block, label }:
  { value: T; onChange: (v: T) => void; options: readonly { value: T; label: ComponentChildren }[]; block?: boolean; label?: string }) {
  return (
    <div class={cx('seg', block && 'seg--block')} role="group" aria-label={label}>
      {options.map(o => <button key={o.value} type="button" class="seg__btn" aria-pressed={o.value === value ? 'true' : 'false'} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

export function Chip({ pressed, onClick, children, class: cls }: { pressed?: boolean; onClick?: () => void; children: ComponentChildren; class?: string }) {
  if (!onClick) return <span class={cx('chip', 'chip--static', cls)}>{children}</span>;
  return <button type="button" class={cx('chip', cls)} aria-pressed={pressed ? 'true' : 'false'} onClick={onClick}>{children}</button>;
}

export function Tabs<T extends string>({ value, onChange, tabs, label }: { value: T; onChange: (v: T) => void; tabs: readonly { id: T; label: string }[]; label?: string }) {
  return (
    <div class="tabs" role="tablist" aria-label={label}>
      {tabs.map(t => <button key={t.id} type="button" role="tab" class="tabs__btn" aria-selected={t.id === value ? 'true' : 'false'} onClick={() => onChange(t.id)}>{t.label}</button>)}
    </div>
  );
}

export function SearchBox({ value, onInput, placeholder = 'Search', autoFocus }: { value: string; onInput: (v: string) => void; placeholder?: string; autoFocus?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (autoFocus && window.matchMedia('(min-width: 720px)').matches) ref.current?.focus(); }, []);
  return (
    <div class="search">
      <Search size={18} />
      <input ref={ref} class="input" type="search" enterKeyHint="search" autoComplete="off" autoCorrect="off" spellcheck={false} placeholder={placeholder} aria-label={placeholder} value={value} onInput={e => onInput((e.currentTarget as HTMLInputElement).value)} />
      {value ? <IconBtn label="Clear search" size="sm" class="search__clear" onClick={() => { onInput(''); ref.current?.focus(); }}><X size={16} /></IconBtn> : null}
    </div>
  );
}

// ---------- identity ----------

/** Resolve a stored photo reference to something an <img> can show. */
export function usePhoto(ref: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (ref) photoUrl(ref).then(u => { if (live) setUrl(u); }, () => { if (live) setUrl(null); });
    return () => { live = false; };
  }, [ref]);
  return url;
}

export function Avatar({ name, tint = 1, photo, size, class: cls }: { name: string; tint?: number; photo?: string | null; size?: 'sm' | 'lg' | 'xl'; class?: string }) {
  const url = usePhoto(photo);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  return (
    <span class={cx('avatar', `avatar--t${((tint - 1) % 6) + 1}`, size && `avatar--${size}`, cls)} aria-hidden="true">
      {url && !broken ? <img src={url} alt="" onError={() => setBroken(true)} /> : initials(name)}
    </span>
  );
}

export function Photo({ photo, alt, class: cls, onClick }: { photo: string; alt: string; class?: string; onClick?: () => void }) {
  const url = usePhoto(photo);
  const [broken, setBroken] = useState(false);
  if (!url || broken) return <div class={cx('photo photo--empty', cls)} role="img" aria-label={broken ? 'Photo unavailable' : 'Loading photo'} />;
  return <img class={cx('photo', cls)} src={url} alt={alt} loading="lazy" onError={() => setBroken(true)} onClick={onClick} />;
}

export function Badge({ tone, children, class: cls }: { tone?: 'good' | 'warn' | 'bad' | 'line' | 'solid'; children: ComponentChildren; class?: string }) {
  return <span class={cx('badge', tone && `badge--${tone}`, cls)}>{children}</span>;
}

// ---------- figures ----------

export function Meter({ value, max, thin, label, color }: { value: number; max: number; thin?: boolean; label?: string; color?: string }) {
  const pct = max > 0 ? clamp((value / max) * 100, 0, 100) : 0;
  return (
    <div class={cx('meter', thin && 'meter--thin')} role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(value)} aria-label={label}>
      <div class="meter__fill" style={{ width: pct + '%', ...(color ? { background: color } : {}) }} />
    </div>
  );
}

export function Ring({ value, max, size = 72, stroke = 6, children, label, color }: { value: number; max: number; size?: number; stroke?: number; children?: ComponentChildren; label?: string; color?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = max > 0 ? clamp(value / max, 0, 1) : 0;
  return (
    <div class="ring" style={{ width: size, height: size }} role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(value)} aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle class="ring__track" cx={size / 2} cy={size / 2} r={r} fill="none" stroke-width={stroke} />
        <circle class="ring__bar" cx={size / 2} cy={size / 2} r={r} fill="none" stroke-width={stroke} stroke-linecap="round" stroke-dasharray={c} stroke-dashoffset={c * (1 - pct)} style={color ? { stroke: color } : undefined} />
      </svg>
      {children ? <div class="ring__label">{children}</div> : null}
    </div>
  );
}

/** A change figure with an arrow and a tone. `better` says which direction is good news. */
export function Delta({ value, unit = '', dp = 1, better = 'none' }: { value: number | null | undefined; unit?: string; dp?: number; better?: 'up' | 'down' | 'none' }) {
  if (value == null || Number.isNaN(value)) return null;
  const flat = Math.abs(value) < Math.pow(10, -dp) / 2;
  const up = value > 0;
  const tone = flat || better === 'none' ? 'flat' : (up ? better === 'up' : better === 'down') ? 'good' : 'bad';
  return (
    <span class={cx('delta', `delta--${tone}`)}>
      {flat ? null : up ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
      <span>{flat ? 'No change' : `${signed(value, dp)}${unit ? ' ' + unit : ''}`}</span>
    </span>
  );
}

export function Stat({ label, value, unit, foot, small }: { label: string; value: ComponentChildren; unit?: string; foot?: ComponentChildren; small?: boolean }) {
  return (
    <div class="stat">
      <span class="eyebrow">{label}</span>
      <span class={cx('stat__value', small && 'stat__value--sm')}>{value}{unit ? <span class="stat__unit">{unit}</span> : null}</span>
      {foot ? <span class="stat__foot">{foot}</span> : null}
    </div>
  );
}

// ---------- feedback ----------

export function Spinner({ inverse }: { inverse?: boolean }) {
  return <span class={cx('spinner', inverse && 'spinner--inverse')} role="status" aria-label="Loading" />;
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return <div class="loading"><Spinner /><span>{label}</span></div>;
}

export function Empty({ art, title, children, action }: { art?: ComponentChildren; title: string; children?: ComponentChildren; action?: ComponentChildren }) {
  return (
    <div class="empty">
      {art ? <div class="empty__art">{art}</div> : null}
      <h3 class="display t-h3">{title}</h3>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}

export function Banner({ tone, icon, children, class: cls }: { tone?: 'warn' | 'bad' | 'good'; icon?: ComponentChildren; children: ComponentChildren; class?: string }) {
  return <div class={cx('banner', tone && `banner--${tone}`, cls)} role={tone === 'bad' ? 'alert' : 'note'}>{icon}<div class="grow">{children}</div></div>;
}

// ---------- layout ----------

export function Card({ lg, flush, inverse, sunk, plain, class: cls, children, ...rest }: Div & { lg?: boolean; flush?: boolean; inverse?: boolean; sunk?: boolean; plain?: boolean }) {
  return <div class={cx('card', lg && 'card--lg', flush && 'card--flush', inverse && 'card--inverse', sunk && 'card--sunk', plain && 'card--plain', cls as string)} {...rest}>{children}</div>;
}

export function SecHead({ title, action, eyebrow }: { title: string; action?: ComponentChildren; eyebrow?: string }) {
  return (
    <div class="sec-head">
      <div class="stack stack-4">
        {eyebrow ? <span class="eyebrow">{eyebrow}</span> : null}
        <h2 class="display t-h2">{title}</h2>
      </div>
      {action}
    </div>
  );
}

export function DateNav({ label, sub, onPrev, onNext, onLabel, nextDisabled }: { label: string; sub?: string; onPrev: () => void; onNext: () => void; onLabel?: () => void; nextDisabled?: boolean }) {
  return (
    <div class="datenav">
      <IconBtn label="Previous" variant="soft" onClick={onPrev}><ChevronLeft size={20} /></IconBtn>
      <button type="button" class="datenav__label" onClick={onLabel} disabled={!onLabel}>
        <span class="strong">{label}</span>
        {sub ? <span class="t-micro faint">{sub}</span> : null}
      </button>
      <IconBtn label="Next" variant="soft" onClick={onNext} disabled={nextDisabled}><ChevronRight size={20} /></IconBtn>
    </div>
  );
}

/** A row that is one big button. */
export function RowButton({ onClick, children, class: cls, pad }: { onClick: () => void; children: ComponentChildren; class?: string; pad?: boolean }) {
  return <button type="button" class={cx('row row--click', pad && 'row--pad', cls)} onClick={onClick}>{children}</button>;
}

export const n0 = (v: number | null | undefined) => fmtNum(v, 0);

/** Re-render on an interval (timers, "now" lines). */
export function useTick(ms: number, active = true): number {
  const [t, setT] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setT(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms, active]);
  return t;
}

/** Width of an element, tracked. */
export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(entries => { for (const e of entries) setW(Math.round(e.contentRect.width)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const f = () => setOn(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [query]);
  return on;
}
