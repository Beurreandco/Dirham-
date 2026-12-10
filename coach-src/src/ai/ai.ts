/**
 * Asking Claude.
 *
 * Inside Claude the app uses the viewer's own Claude through the `sample` capability: no key, nothing to set up.
 * Anywhere else the assistant is simply off and every AI control hides itself.
 *
 * Rules this module keeps for the rest of the app:
 *  - a call only ever starts from something the coach pressed;
 *  - nothing is retried automatically;
 *  - once Claude says the feature is not allowed in this view, the app stops offering it.
 */

import { useEffect, useState } from 'preact/hooks';
import { inClaude } from '../store/backend';

export interface AiTurn { role: 'user' | 'assistant'; content: string; }
export type AiInput = string | AiTurn[];
export type AiTier = 'quick' | 'default' | 'complex';

export interface AiOptions {
  /** receives the whole answer so far, each time it grows */
  onText?: (text: string) => void;
  signal?: AbortSignal;
  images?: Blob[];
  tier?: AiTier;
  /** always ask again instead of replaying a recent identical answer (chat turns, "try another") */
  fresh?: boolean;
}

export interface AiState {
  /** checking: still finding out · ready · off: not available here */
  status: 'checking' | 'ready' | 'off';
  /** why it is off, in words for the coach */
  reason: string | null;
  images: boolean;
  imageTypes: string[];
  maxImages: number;
}

export class AiError extends Error {
  code: string;
  /** the part of the answer that may stay on screen */
  partial?: string;
  constructor(code: string, message: string, partial?: string) { super(message); this.name = 'AiError'; this.code = code; this.partial = partial; }
  get cancelled(): boolean { return this.code === 'cancelled'; }
}

interface SampleLimits { maxPromptBytes: number; images?: { maxCount: number; maxInputBytes: number; mediaTypes: string[] }; }
interface SampleFn {
  (input: AiInput, options?: Record<string, unknown>): Promise<{ text: string; truncated: boolean }>;
  json<T = unknown>(input: AiInput, options?: Record<string, unknown>): Promise<T>;
  limits(): Promise<SampleLimits>;
}

const OFF_OUTSIDE = 'The assistant runs on your Claude account, so it works when Sable is opened inside Claude.';
const OFF_DECLINED = 'The assistant is switched off for this visit. Reload the app to be asked again.';
const OFF_ACCOUNT = 'Claude is not available for this account, so the assistant is off.';

let state: AiState = { status: 'checking', reason: null, images: false, imageTypes: [], maxImages: 0 };
let sample: SampleFn | null = null;
let started: Promise<void> | null = null;
const subs = new Set<() => void>();

function set(patch: Partial<AiState>): void {
  state = { ...state, ...patch };
  subs.forEach(f => f());
}

export const getAi = (): AiState => state;

/** Find out whether Claude can be asked in this view. Safe to call many times. */
export function initAi(): Promise<void> {
  if (started) return started;
  started = (async () => {
    if (!inClaude()) { set({ status: 'off', reason: OFF_OUTSIDE }); return; }
    try {
      const fn = (await window.claude!.use('sample')) as SampleFn | null;
      if (typeof fn !== 'function') { set({ status: 'off', reason: OFF_OUTSIDE }); return; }
      sample = fn;
      set({ status: 'ready', reason: null });
      const limits = await fn.limits().catch(() => null);
      if (limits?.images) set({ images: true, imageTypes: limits.images.mediaTypes ?? [], maxImages: limits.images.maxCount ?? 1 });
    } catch {
      set({ status: 'off', reason: OFF_OUTSIDE });
    }
  })();
  return started;
}

export function useAi(): AiState {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump(n => n + 1);
    subs.add(f);
    void initAi();
    return () => { subs.delete(f); };
  }, []);
  return state;
}

const HIDE = ['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'];

function toAiError(e: unknown): AiError {
  if (e instanceof AiError) return e;
  const any = (e ?? {}) as { code?: unknown; message?: unknown; text?: unknown; reason?: unknown };
  const code = typeof any.code === 'string' ? any.code : 'upstream_error';
  const partial = typeof any.text === 'string' && any.text.trim() ? any.text : undefined;
  if (HIDE.includes(code)) set({ status: 'off', reason: code === 'not_granted' ? OFF_DECLINED : OFF_ACCOUNT });
  if (code === 'images_unavailable') set({ images: false });
  return new AiError(code === 'rate_limited' && any.reason === 'usage_limit' ? 'usage_limit' : code, typeof any.message === 'string' ? any.message : 'Claude could not answer.', code === 'refused' ? undefined : partial);
}

/** A sentence for the coach about a failed request. Empty for a request they stopped themselves. */
export function aiMessage(e: unknown): string {
  const err = toAiError(e);
  switch (err.code) {
    case 'cancelled': return '';
    case 'usage_limit': return 'You have reached your Claude usage limit for now. Try again later.';
    case 'rate_limited': return 'Claude is busy. Give it a moment, then try again.';
    case 'session_expired': return 'Your Claude session has expired. Reload the app and sign in again.';
    case 'image_rejected': return 'That photo could not be read. Try a different one (JPEG or PNG).';
    case 'images_unavailable': return 'Photos cannot be sent to Claude in this view. Describe the meal in words instead.';
    case 'refused': return 'Claude declined that request. Try wording it differently.';
    case 'empty_completion': return 'Claude came back with nothing. Try asking for less at once.';
    case 'invalid_json': return 'The answer came back in a shape the app could not read. Try again.';
    case 'prompt_too_large': return 'That is too much to send at once. Ask about a shorter period.';
    case 'not_granted': return OFF_DECLINED;
    case 'sampling_disabled': case 'not_declared': case 'capability_disabled': case 'capability_removed': return OFF_ACCOUNT;
    case 'off': return state.reason ?? OFF_OUTSIDE;
    default: return 'The connection to Claude dropped. Try again.';
  }
}

function options(o: AiOptions): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (o.onText) { const cb = o.onText; out.onText = (u: { text: string }) => cb(u.text); }
  if (o.signal) out.signal = o.signal;
  if (o.images?.length) out.images = o.images;
  if (o.tier && o.tier !== 'default') out.modelTier = o.tier;
  if (o.fresh) out.cache = false;
  return out;
}

async function ready(): Promise<SampleFn> {
  await initAi();
  if (!sample || state.status !== 'ready') throw new AiError('off', state.reason ?? OFF_OUTSIDE);
  return sample;
}

/** Ask for prose. Rejects with an AiError; `partial` holds any text worth keeping. */
export async function ask(input: AiInput, o: AiOptions = {}): Promise<{ text: string; truncated: boolean }> {
  const fn = await ready();
  try {
    const res = await fn(input, options(o));
    return { text: String(res?.text ?? ''), truncated: !!res?.truncated };
  } catch (e) { throw toAiError(e); }
}

/** Ask for data. Nothing about the shape is guaranteed: callers check the fields they use. */
export async function askJson<T = unknown>(input: AiInput, o: AiOptions = {}): Promise<T> {
  const fn = await ready();
  try {
    return await fn.json<T>(input, options(o));
  } catch (e) { throw toAiError(e); }
}

// ---------- a small hook for "press, wait, show" flows ----------

export interface AiTask<T> {
  busy: boolean;
  /** text that has streamed so far (prose tasks) */
  text: string;
  error: string | null;
  result: T | null;
  run: (job: (ctl: { signal: AbortSignal; onText: (t: string) => void }) => Promise<T>) => Promise<T | null>;
  stop: () => void;
  reset: () => void;
}

export function useAiTask<T>(): AiTask<T> {
  const [s, setS] = useState<{ busy: boolean; text: string; error: string | null; result: T | null }>({ busy: false, text: '', error: null, result: null });
  const [box] = useState<{ ctl: AbortController | null; live: boolean }>(() => ({ ctl: null, live: true }));
  useEffect(() => () => { box.live = false; box.ctl?.abort(); }, []);
  const run: AiTask<T>['run'] = async job => {
    box.ctl?.abort();
    const ctl = new AbortController();
    box.ctl = ctl;
    setS({ busy: true, text: '', error: null, result: null });
    try {
      const result = await job({ signal: ctl.signal, onText: t => { if (box.live && box.ctl === ctl) setS(p => ({ ...p, text: t })); } });
      if (box.live && box.ctl === ctl) setS(p => ({ ...p, busy: false, result }));
      return result;
    } catch (e) {
      const err = toAiError(e);
      if (box.live && box.ctl === ctl) setS(p => ({ busy: false, text: err.code === 'refused' ? '' : (err.partial ?? p.text), error: aiMessage(err) || null, result: null }));
      return null;
    }
  };
  return {
    ...s, run,
    stop: () => box.ctl?.abort(),
    reset: () => { box.ctl?.abort(); box.ctl = null; setS({ busy: false, text: '', error: null, result: null }); },
  };
}
