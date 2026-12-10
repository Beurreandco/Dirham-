/** Small shared helpers: ids, numbers, units, collections. */

export function uid(len = 10): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[bytes[i] % 36];
  // ids never start with a digit, so they read as words in links and prompts
  return alphabet[bytes[0] % 26] + out.slice(1);
}

/** Deep copy that also drops undefined values, so a document is always plain JSON. */
export function clone<T>(v: T): T {
  return v == null ? v : (JSON.parse(JSON.stringify(v)) as T);
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export const avg = (xs: number[]) => (xs.length ? sum(xs) / xs.length : 0);
export const round = (v: number, dp = 0) => { const k = Math.pow(10, dp); return Math.round(v * k) / k; };
export function roundTo(v: number, step: number): number { return Math.round(v / step) * step; }

export function num(v: unknown): number | null {
  if (v === '' || v == null) return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
  return isFinite(n) ? n : null;
}

export function fmtNum(v: number | null | undefined, dp = 0): string {
  if (v == null || !isFinite(v)) return '–';
  return v.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: dp });
}
/** Compact figure for stat tiles: 1,284 / 12.9K / 4.2M */
export function fmtCompact(v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return '–';
  const a = Math.abs(v);
  if (a < 10000) return fmtNum(v, a < 100 && v % 1 !== 0 ? 1 : 0);
  if (a < 1e6) return (v / 1e3).toFixed(a < 1e5 ? 1 : 0).replace(/\.0$/, '') + 'K';
  return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
}
export function signed(v: number, dp = 1): string {
  const r = round(v, dp);
  if (r === 0) return '0';
  return (r > 0 ? '+' : '−') + fmtNum(Math.abs(r), dp);
}
export function pct(part: number, whole: number): number { return whole > 0 ? Math.round((part / whole) * 100) : 0; }

export function fmtMoney(v: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: v % 1 === 0 ? 0 : 2 }).format(v);
  } catch {
    return `${currency} ${fmtNum(v, 2)}`;
  }
}

// ----- units (everything is stored metric) -----
export const KG_PER_LB = 0.45359237;
export const CM_PER_IN = 2.54;
export type WeightUnit = 'kg' | 'lb';
export type LengthUnit = 'cm' | 'in';

export function kgTo(kg: number, unit: WeightUnit): number { return unit === 'lb' ? kg / KG_PER_LB : kg; }
export function toKg(v: number, unit: WeightUnit): number { return unit === 'lb' ? v * KG_PER_LB : v; }
export function cmTo(cm: number, unit: LengthUnit): number { return unit === 'in' ? cm / CM_PER_IN : cm; }
export function toCm(v: number, unit: LengthUnit): number { return unit === 'in' ? v * CM_PER_IN : v; }

/** Display a stored weight in the coach's unit. Loads round to a quarter, body weight to a tenth. */
export function showWeight(kg: number | null | undefined, unit: WeightUnit, dp = 1): string {
  if (kg == null || !isFinite(kg)) return '–';
  return fmtNum(round(kgTo(kg, unit), dp), dp);
}
export function showLoad(kg: number | null | undefined, unit: WeightUnit): string {
  if (kg == null || !isFinite(kg)) return '–';
  const v = kgTo(kg, unit);
  return fmtNum(unit === 'lb' ? roundTo(v, 0.5) : roundTo(v, 0.25), 2);
}
export function loadValue(kg: number | null | undefined, unit: WeightUnit): number | null {
  if (kg == null || !isFinite(kg)) return null;
  const v = kgTo(kg, unit);
  return round(unit === 'lb' ? roundTo(v, 0.5) : roundTo(v, 0.25), 2);
}
export function showLength(cm: number | null | undefined, unit: LengthUnit): string {
  if (cm == null || !isFinite(cm)) return '–';
  return fmtNum(round(cmTo(cm, unit), 1), 1);
}

// ----- collections -----
export function groupBy<T>(xs: T[], key: (x: T) => string): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (const x of xs) (out[key(x)] ||= []).push(x);
  return out;
}
export function sortBy<T>(xs: T[], ...keys: ((x: T) => string | number)[]): T[] {
  return xs.slice().sort((a, b) => {
    for (const k of keys) {
      const ka = k(a), kb = k(b);
      if (ka < kb) return -1;
      if (ka > kb) return 1;
    }
    return 0;
  });
}
export function desc<T>(xs: T[], key: (x: T) => string | number): T[] {
  return xs.slice().sort((a, b) => { const ka = key(a), kb = key(b); return ka < kb ? 1 : ka > kb ? -1 : 0; });
}
export function uniq<T>(xs: T[]): T[] { return Array.from(new Set(xs)); }
export function omit<T extends Record<string, unknown>>(obj: T, key: string): T {
  if (!(key in obj)) return obj;
  const { [key]: _drop, ...rest } = obj;
  return rest as T;
}
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '·';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
export function firstName(name: string): string { return name.trim().split(/\s+/)[0] || name; }
export function plural(n: number, one: string, many?: string): string { return `${fmtNum(n)} ${n === 1 ? one : many ?? one + 's'}`; }
export function titleCase(s: string): string { return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()); }
export function matches(haystack: string, q: string): boolean {
  if (!q) return true;
  const h = haystack.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => h.includes(w));
}
export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): ((...a: A) => void) & { flush(): void; cancel(): void } {
  let t: ReturnType<typeof setTimeout> | null = null;
  let last: A | null = null;
  const run = () => { t = null; if (last) { const a = last; last = null; fn(...a); } };
  const wrapped = ((...a: A) => { last = a; if (t) clearTimeout(t); t = setTimeout(run, ms); }) as ((...a: A) => void) & { flush(): void; cancel(): void };
  wrapped.flush = () => { if (t) { clearTimeout(t); run(); } };
  wrapped.cancel = () => { if (t) clearTimeout(t); t = null; last = null; };
  return wrapped;
}
/** Seeded random numbers (mulberry32) for repeatable sample data. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function safeLocal(key: string, value?: string | null): string | null {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
    return value;
  } catch { return null; }
}
