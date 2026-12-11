/** Local-date helpers. Dates are stored as plain YYYY-MM-DD strings in the coach's own time zone. */

export type ISODate = string;
export type MonthKey = string;

const pad = (n: number) => (n < 10 ? '0' + n : '' + n);

export function toISO(d: Date): ISODate {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function parseISO(s: ISODate): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}
export const today = (): ISODate => toISO(new Date());
export const nowISO = (): string => new Date().toISOString();
export const nowTime = (): string => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export function addDays(s: ISODate, n: number): ISODate {
  const d = parseISO(s);
  d.setDate(d.getDate() + n);
  return toISO(d);
}
export function addMonths(s: ISODate, n: number): ISODate {
  const d = parseISO(s);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return toISO(d);
}
/** Whole days from `from` to `to`: positive when `to` is later. */
export function diffDays(from: ISODate, to: ISODate): number {
  return Math.round((parseISO(to).getTime() - parseISO(from).getTime()) / 86400000);
}
export const monthKey = (s: ISODate): MonthKey => s.slice(0, 7);
export const yearKey = (s: ISODate): string => s.slice(0, 4);
export const dayKey = (s: ISODate): string => s.slice(8, 10);
export function addMonthKey(m: MonthKey, n: number): MonthKey {
  return monthKey(addMonths(m + '-01', n));
}
export function monthsBetween(from: MonthKey, to: MonthKey): MonthKey[] {
  const out: MonthKey[] = [];
  let cur = from;
  let guard = 0;
  while (cur <= to && guard++ < 600) { out.push(cur); cur = addMonthKey(cur, 1); }
  return out;
}
export const weekday = (s: ISODate): number => parseISO(s).getDay();

export function startOfWeek(s: ISODate, weekStart: number): ISODate {
  const wd = weekday(s);
  const back = (wd - weekStart + 7) % 7;
  return addDays(s, -back);
}
export function weekDays(s: ISODate, weekStart: number): ISODate[] {
  const start = startOfWeek(s, weekStart);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}
export function monthGrid(m: MonthKey, weekStart: number): ISODate[] {
  const first = m + '-01';
  const start = startOfWeek(first, weekStart);
  const out: ISODate[] = [];
  for (let i = 0; i < 42; i++) out.push(addDays(start, i));
  // drop a trailing week that lies fully in the next month
  if (monthKey(out[35]) !== m) out.length = 35;
  return out;
}
export function daysInMonth(m: MonthKey): number {
  const [y, mo] = m.split('-').map(Number);
  return new Date(y, mo, 0).getDate();
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = JSON.stringify(opts);
  let f = fmtCache.get(key);
  if (!f) { f = new Intl.DateTimeFormat(undefined, opts); fmtCache.set(key, f); }
  return f;
}
export type DateStyle = 'short' | 'medium' | 'long' | 'weekday' | 'day' | 'month' | 'monthYear' | 'dow' | 'dowShort' | 'dowLetter';
export function fmtDate(s: ISODate | undefined | null, style: DateStyle = 'medium'): string {
  if (!s) return '';
  const d = parseISO(s);
  const thisYear = d.getFullYear() === new Date().getFullYear();
  switch (style) {
    case 'short': return fmt({ day: 'numeric', month: 'short' }).format(d);
    case 'medium': return fmt(thisYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
    case 'long': return fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(d);
    case 'weekday': return fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(d);
    case 'day': return String(d.getDate());
    case 'month': return fmt({ month: 'long' }).format(d);
    case 'monthYear': return fmt({ month: 'long', year: 'numeric' }).format(d);
    case 'dow': return fmt({ weekday: 'long' }).format(d);
    case 'dowShort': return fmt({ weekday: 'short' }).format(d);
    case 'dowLetter': return fmt({ weekday: 'narrow' }).format(d);
  }
}
export function fmtMonth(m: MonthKey): string { return fmtDate(m + '-01', 'monthYear'); }

/** "Today", "Yesterday", "Tomorrow", "in 3 days", "5 days ago", then a date. */
export function relDay(s: ISODate | undefined | null, base: ISODate = today()): string {
  if (!s) return '';
  const n = diffDays(base, s);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  if (n > 1 && n < 7) return `In ${n} days`;
  if (n < -1 && n > -7) return `${-n} days ago`;
  return fmtDate(s, 'medium');
}
/** relDay for the middle of a sentence: "today", "in 3 days", but a date keeps its capital ("Nov 27"). */
export function relDayLower(s: ISODate | undefined | null, base: ISODate = today()): string {
  const r = relDay(s, base);
  return /^(Today|Tomorrow|Yesterday|In \d|\d+ days ago)/.test(r) ? r.charAt(0).toLowerCase() + r.slice(1) : r;
}
export function ago(s: ISODate | undefined | null, base: ISODate = today()): string {
  if (!s) return 'never';
  const n = diffDays(s, base);
  if (n <= 0) return 'today';
  if (n === 1) return 'yesterday';
  if (n < 14) return `${n} days ago`;
  if (n < 60) return `${Math.round(n / 7)} weeks ago`;
  if (n < 365) return `${Math.round(n / 30)} months ago`;
  return `${(n / 365).toFixed(1)} years ago`;
}
/** Local clock time ('HH:MM') of a full timestamp, for showing when something started. */
export function clockOf(stamp: string | undefined | null): string {
  const d = stamp ? new Date(stamp) : null;
  return d && !isNaN(d.getTime()) ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
}
export function fmtTime(t: string | undefined | null): string {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const d = new Date(2000, 0, 1, h || 0, m || 0);
  return fmt({ hour: 'numeric', minute: '2-digit' }).format(d);
}
export function addMinutes(t: string, mins: number): string {
  const [h, m] = t.split(':').map(Number);
  const total = ((h * 60 + m + mins) % 1440 + 1440) % 1440;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}
export function ageFrom(birthdate: ISODate | undefined | null | ''): number | null {
  if (!birthdate) return null;
  const b = parseISO(birthdate);
  const n = new Date();
  let a = n.getFullYear() - b.getFullYear();
  if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--;
  return a >= 0 && a < 130 ? a : null;
}
export function fmtDuration(mins: number | null | undefined): string {
  if (mins == null || !isFinite(mins)) return '';
  const m = Math.round(mins);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}
export function fmtClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}
export function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return 'Still up';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}
