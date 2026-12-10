/** The Progress tab of a client's profile (weight, measurements, strength, volume, photos, check-ins) and the check-in sheet. */

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Camera, ChevronRight, Download, Ellipsis, ImagePlus, Pencil, Scale, Sparkles, Trash2, Trophy, X } from 'lucide-preact';
import { MEASURES, MEASURE_LABEL } from '../data/library';
import { bmi, smooth, weeksToTarget, weightTrend } from '../lib/calc';
import { addDays, diffDays, fmtClock, fmtDate, nowISO, relDay, relDayLower, startOfWeek, today, type ISODate } from '../lib/dates';
import { cmTo, fmtCompact, fmtNum, kgTo, plural, round, showLength, showLoad, showWeight, signed, sum, toCm, toKg, uid } from '../lib/util';
import { deleteBodyEntry, photosAvailable, removePhoto, saveBodyEntry, storePhoto } from '../store/actions';
import { saveFile } from '../store/backup';
import { bodyOf, exerciseHistory, exercisesLogged, logsOf, measureSeries } from '../store/selectors';
import { ensureAllWorkouts, getState, useStore } from '../store/store';
import type { BodyEntry, Client, ClientData, ExMode, MeasureKey, Pose, WorkoutLog } from '../store/types';
import { AiOnly, openBrief } from '../ui/ai-ui';
import { BarChart, LineChart, SERIES, type LineSeries } from '../ui/charts';
import { Button, Card, Delta, Empty, Field, IconBtn, NumInput, Photo, SecHead, Seg, Select, Spinner, Stat, TextArea, TextInput, cx } from '../ui/kit';
import { Dunes, Vessel } from '../ui/motifs';
import { SheetFrame, confirm, menu, openSheet, toast } from '../ui/overlays';
import '../styles/progress.css';

// ------------------------------------------------------------------ helpers

/** Chart x values are whole days counted from a fixed date, so a tick can be turned back into a date. */
const EPOCH: ISODate = '2020-01-01';
const dayNum = (d: ISODate): number => diffDays(EPOCH, d);
const fromDay = (n: number): ISODate => addDays(EPOCH, Math.round(n));
const xDate = (x: number): string => fmtDate(fromDay(x), 'short');

type Range = '1m' | '3m' | '6m' | '1y' | 'all';
const RANGES: { value: Range; label: string }[] = [
  { value: '1m', label: '1M' }, { value: '3m', label: '3M' }, { value: '6m', label: '6M' }, { value: '1y', label: '1Y' }, { value: 'all', label: 'All' },
];
const RANGE_DAYS: Record<Range, number | null> = { '1m': 31, '3m': 92, '6m': 183, '1y': 366, all: null };
const RANGE_WORDS: Record<Range, string> = { '1m': 'the last month', '3m': 'the last 3 months', '6m': 'the last 6 months', '1y': 'the last year', all: 'all time' };

const POSES: Pose[] = ['front', 'side', 'back'];
const POSE_LABEL: Record<Pose, string> = { front: 'Front', side: 'Side', back: 'Back' };

/** One entry per day (the latest one), oldest first. */
function lastPerDay<T extends { date: ISODate }>(xs: T[]): T[] {
  const by = new Map<ISODate, T>();
  for (const x of xs) by.set(x.date, x);
  return Array.from(by.values()).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

const betterFor = (c: Client): 'up' | 'down' | 'none' => (c.goalType === 'fat_loss' ? 'down' : c.goalType === 'muscle' ? 'up' : 'none');

function entrySummary(e: BodyEntry, wu: 'kg' | 'lb'): string {
  const bits: string[] = [];
  if (e.weightKg) bits.push(`${showWeight(e.weightKg, wu)} ${wu}`);
  if (e.bodyFat) bits.push(`${fmtNum(e.bodyFat, 1)}% body fat`);
  const m = Object.values(e.measures ?? {}).filter(Boolean).length;
  if (m) bits.push(plural(m, 'measurement'));
  const p = e.photos?.length ?? 0;
  if (p) bits.push(plural(p, 'photo'));
  return bits.join(' · ') || 'Note only';
}

// ------------------------------------------------------------------ check-in sheet

interface PhotoSlot { ref: string; pose: Pose; }

function PoseSlot({ pose, photo, busy, onPick, onRemove }: { pose: Pose; photo?: PhotoSlot; busy: boolean; onPick: (f: File) => void; onRemove: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div class="pg-slot">
      {photo ? (
        <div class="pg-slot__frame">
          <Photo photo={photo.ref} alt={`${POSE_LABEL[pose]} photo`} />
          <IconBtn label={`Remove ${POSE_LABEL[pose].toLowerCase()} photo`} size="sm" class="pg-slot__remove" onClick={onRemove}><X size={16} /></IconBtn>
        </div>
      ) : (
        <label class={cx('pg-slot__frame', 'pg-slot__frame--empty', busy && 'pg-slot__frame--busy')}>
          <input ref={input} class="file-input" type="file" accept="image/*" disabled={busy} aria-label={`Add ${POSE_LABEL[pose].toLowerCase()} photo`}
            onChange={e => {
              const el = e.currentTarget as HTMLInputElement;
              const f = el.files?.[0];
              el.value = '';
              if (f) onPick(f);
            }} />
          {busy ? <Spinner /> : <ImagePlus size={22} />}
        </label>
      )}
      <span class="t-micro faint">{POSE_LABEL[pose]}</span>
    </div>
  );
}

function CheckInForm({ client, entry, close }: { client: Client; entry?: BodyEntry; close: () => void }) {
  const settings = useStore(s => s.settings);
  const cd = useStore(s => s.clientData[client.id]);
  const wu = settings.weightUnit, lu = settings.lengthUnit;
  const history = useMemo(() => bodyOf(cd).filter(e => e.id !== entry?.id), [cd?.body, entry?.id]);
  const lastWeight = [...history].reverse().find(e => e.weightKg);
  const lastMeasure = (k: MeasureKey): number | undefined => [...history].reverse().find(e => e.measures?.[k])?.measures?.[k];
  const usedKeys = useMemo(() => {
    const used = new Set<MeasureKey>();
    for (const e of bodyOf(cd)) for (const k of MEASURES) if (e.measures?.[k]) used.add(k);
    return used;
  }, [cd?.body]);

  const [date, setDate] = useState<ISODate>(entry?.date ?? today());
  const [weight, setWeight] = useState<number | null>(entry?.weightKg ? round(kgTo(entry.weightKg, wu), 1) : null);
  const [fat, setFat] = useState<number | null>(entry?.bodyFat ?? null);
  const [measures, setMeasures] = useState<Partial<Record<MeasureKey, number | null>>>(() => {
    const out: Partial<Record<MeasureKey, number | null>> = {};
    for (const k of MEASURES) { const v = entry?.measures?.[k]; if (v) out[k] = round(cmTo(v, lu), 1); }
    return out;
  });
  const [photos, setPhotos] = useState<PhotoSlot[]>(() => entry?.photos ?? []);
  const [note, setNote] = useState(entry?.note ?? '');
  const [busyPose, setBusyPose] = useState<Pose | null>(null);
  const [showAll, setShowAll] = useState(false);
  const canPhoto = photosAvailable();

  // Photos picked in this sheet are stored straight away; if the sheet closes without saving they are cleared out again.
  const added = useRef<string[]>([]);
  const kept = useRef(false);
  useEffect(() => () => { if (!kept.current) added.current.forEach(r => void removePhoto(r)); }, []);

  const baseKeys: MeasureKey[] = usedKeys.size ? MEASURES.filter(k => usedKeys.has(k)) : ['chest', 'waist', 'hips'];
  const visible = showAll ? MEASURES : MEASURES.filter(k => baseKeys.includes(k) || measures[k] != null);

  const pick = async (pose: Pose, file: File) => {
    if (!file.type.startsWith('image/')) { toast('Choose an image file', { tone: 'bad' }); return; }
    if (file.size > 30 * 1024 * 1024) { toast('That photo is too large', { tone: 'bad' }); return; }
    setBusyPose(pose);
    try {
      const ref = await storePhoto(file, 1600);
      added.current.push(ref);
      setPhotos(p => [...p.filter(x => x.pose !== pose), { ref, pose }]);
    } catch {
      toast('The photo could not be saved. Try again.', { tone: 'bad' });
    } finally { setBusyPose(null); }
  };
  const dropPhoto = (pose: Pose) => setPhotos(p => p.filter(x => x.pose !== pose));

  const save = () => {
    if (!date) { toast('Choose a date', { tone: 'bad' }); return; }
    if (date > today()) { toast('A check-in cannot be in the future', { tone: 'bad' }); return; }
    const origKg = entry?.weightKg ?? null;
    let weightKg: number | null = null;
    if (weight != null && weight > 0) {
      // Untouched values keep their stored precision; only an edited figure is converted again.
      weightKg = origKg != null && round(kgTo(origKg, wu), 1) === weight ? origKg : round(toKg(weight, wu), 2);
      if (weightKg < 20 || weightKg > 400) { toast(`Check the weight: ${fmtNum(weight, 1)} ${wu} looks off`, { tone: 'bad' }); return; }
    }
    if (fat != null && fat > 0 && (fat < 2 || fat > 75)) { toast('Body fat should be between 2 and 75%', { tone: 'bad' }); return; }
    const m: Partial<Record<MeasureKey, number>> = {};
    for (const k of MEASURES) {
      const v = measures[k];
      if (v == null || !(v > 0)) continue;
      const orig = entry?.measures?.[k];
      const cm = orig != null && round(cmTo(orig, lu), 1) === v ? orig : round(toCm(v, lu), 1);
      if (cm < 5 || cm > 300) { toast(`Check ${MEASURE_LABEL[k].toLowerCase()}: ${fmtNum(v, 1)} ${lu} looks off`, { tone: 'bad' }); return; }
      m[k] = cm;
    }
    const bodyFat = fat != null && fat > 0 ? round(fat, 1) : null;
    if (weightKg == null && bodyFat == null && !Object.keys(m).length && !photos.length && !note.trim()) {
      toast('Add a weight, a measurement, a photo or a note first', { tone: 'bad' });
      return;
    }
    const next: BodyEntry = {
      id: entry?.id ?? uid(), date, weightKg, bodyFat, measures: m, photos, note: note.trim(),
      createdAt: entry?.createdAt ?? nowISO(), ...(entry?.demo ? { demo: true } : {}),
    };
    saveBodyEntry(client.id, next, entry);
    kept.current = true;
    // Photos that were on the saved check-in and were taken off are no longer needed.
    const keep = new Set(photos.map(p => p.ref));
    for (const p of entry?.photos ?? []) if (!keep.has(p.ref)) void removePhoto(p.ref);
    for (const r of added.current) if (!keep.has(r)) void removePhoto(r);
    toast(entry ? 'Check-in updated' : 'Check-in saved');
    close();
  };

  const remove = async () => {
    if (!entry) return;
    if (!(await confirm({ title: 'Delete this check-in?', body: `${fmtDate(entry.date, 'long')}. Its measurements and photos are removed too.`, danger: true }))) return;
    try { await deleteBodyEntry(client.id, entry); toast('Check-in deleted'); } catch { toast('Some photos could not be removed.', { tone: 'bad' }); }
    close();
  };

  return (
    <SheetFrame title={entry ? 'Edit check-in' : 'New check-in'} eyebrow={client.name} onClose={close}
      foot={<>
        {entry ? <Button variant="danger" onClick={() => void remove()} aria-label="Delete check-in" style={{ flex: 'none' }}><Trash2 size={16} /></Button> : null}
        <Button variant="primary" block disabled={busyPose != null} onClick={save}>{entry ? 'Save changes' : 'Save check-in'}</Button>
      </>}>
      <div class="stack stack-20">
        <Field label="Date">
          <TextInput type="date" value={date} max={today()} onInput={v => setDate(v)} />
        </Field>

        <div class="form-grid">
          <Field label="Weight" hint={lastWeight ? `Last ${showWeight(lastWeight.weightKg, wu)} ${wu} · ${fmtDate(lastWeight.date)}` : undefined}>
            <NumInput value={weight} onChange={setWeight} suffix={wu} dp={1} max={wu === 'lb' ? 900 : 400} placeholder={lastWeight ? showWeight(lastWeight.weightKg, wu) : ''} aria-label={`Weight in ${wu}`} />
          </Field>
          <Field label="Body fat" hint="Optional">
            <NumInput value={fat} onChange={setFat} suffix="%" dp={1} max={75} aria-label="Body fat percent" />
          </Field>
        </div>

        <div class="stack stack-12">
          <div class="rowx rowx-8 rowx--between">
            <span class="field__label">Measurements · {lu}</span>
            {visible.length < MEASURES.length || showAll ? (
              <button type="button" class="linkrow" onClick={() => setShowAll(v => !v)}>{showAll ? 'Fewer' : 'All measurements'}</button>
            ) : null}
          </div>
          <div class="form-grid">
            {visible.map(k => {
              const last = lastMeasure(k);
              return (
                <Field key={k} label={MEASURE_LABEL[k]}>
                  <NumInput value={measures[k] ?? null} onChange={v => setMeasures(mm => ({ ...mm, [k]: v }))} suffix={lu} dp={1} max={lu === 'in' ? 120 : 300}
                    placeholder={last ? showLength(last, lu) : ''} aria-label={`${MEASURE_LABEL[k]} in ${lu}`} />
                </Field>
              );
            })}
          </div>
          {history.some(e => Object.keys(e.measures ?? {}).length) ? <span class="field__hint">Greyed figures are the last ones recorded.</span> : null}
        </div>

        <div class="stack stack-12">
          <span class="field__label">Progress photos</span>
          {canPhoto ? (
            <>
              <div class="pg-slots">
                {POSES.map(p => <PoseSlot key={p} pose={p} photo={photos.find(x => x.pose === p)} busy={busyPose === p} onPick={f => void pick(p, f)} onRemove={() => dropPhoto(p)} />)}
              </div>
              <span class="field__hint">Same light, same distance and the same three poses each time make photos easy to compare.</span>
            </>
          ) : (
            <p class="t-small muted">Photos are not available in this view.</p>
          )}
        </div>

        <Field label="Note">
          <TextArea value={note} onInput={setNote} rows={2} maxLength={1200} placeholder="Sleep, energy, how clothes fit, anything worth remembering" />
        </Field>
      </div>
    </SheetFrame>
  );
}

export function openCheckIn(client: Client, entry?: BodyEntry): void {
  void openSheet(ctl => <CheckInForm client={client} entry={entry} close={() => ctl.close()} />, { sticky: true });
}

// ------------------------------------------------------------------ weight

function WeightSection({ client, body }: { client: Client; body: BodyEntry[] }) {
  const wu = useStore(s => s.settings.weightUnit);
  const weighIns = useMemo(() => lastPerDay(body.filter(e => e.weightKg)), [body]);
  const span = weighIns.length ? diffDays(weighIns[0].date, today()) : 0;
  const [range, setRange] = useState<Range>(span > 200 ? '6m' : 'all');
  const days = RANGE_DAYS[range];
  const from = days ? addDays(today(), -days) : null;

  const { series, shown } = useMemo(() => {
    const trend = smooth(weighIns.map(e => e.weightKg!), 4);
    const idx = weighIns.map((e, i) => ({ e, t: trend[i] })).filter(x => !from || x.e.date >= from);
    const raw = idx.map(x => ({ x: dayNum(x.e.date), y: round(kgTo(x.e.weightKg!, wu), 1) }));
    const out: LineSeries[] = [];
    if (weighIns.length >= 4 && idx.length >= 2) {
      out.push({ id: 'raw', label: 'Weigh-ins', color: 'var(--ink)', points: raw, faint: true, dots: true });
      out.push({ id: 'trend', label: 'Trend', color: SERIES[0], points: idx.map(x => ({ x: dayNum(x.e.date), y: round(kgTo(x.t, wu), 2) })) });
    } else {
      out.push({ id: 'raw', label: 'Weight', color: 'var(--ink)', points: raw, dots: true, area: true });
    }
    return { series: out, shown: idx.map(x => x.e) };
  }, [weighIns, from, wu]);

  const first = weighIns[0], last = weighIns[weighIns.length - 1];
  const current = last?.weightKg ?? null;
  const target = client.targetWeightKg ?? null;
  const rate = weightTrend(body);
  const eta = weeksToTarget(current, target, rate);
  const sinceStart = first && last && first !== last ? kgTo(last.weightKg!, wu) - kgTo(first.weightKg!, wu) : null;
  const inRange = shown.length >= 2 ? kgTo(shown[shown.length - 1].weightKg!, wu) - kgTo(shown[0].weightKg!, wu) : null;
  const bodyMass = bmi(current, client.heightCm);
  const toGo = current != null && target ? Math.abs(current - target) : null;

  return (
    <>
      <div class="kpis">
        <Card class="kpi">
          <Stat label="Weight" value={current != null ? showWeight(current, wu) : '–'} unit={current != null ? wu : undefined}
            foot={last ? `Weighed ${relDayLower(last.date)}` : 'No weigh-in yet'} />
        </Card>
        <Card class="kpi">
          <Stat label="Since start" value={sinceStart != null ? signed(sinceStart, 1) : '–'} unit={sinceStart != null ? wu : undefined}
            foot={first ? `From ${showWeight(first.weightKg, wu)} ${wu} on ${fmtDate(first.date)}` : 'Needs two weigh-ins'} />
        </Card>
        <Card class="kpi">
          <Stat label="Weekly rate" value={rate != null ? signed(kgTo(rate, wu), 2) : '–'} unit={rate != null ? `${wu} a week` : undefined}
            foot={rate != null ? 'Over the last 6 weeks' : 'Needs 3 weigh-ins in 6 weeks'} />
        </Card>
        <Card class="kpi">
          {target ? (
            <Stat label="To goal" value={toGo != null ? (toGo < 0.2 ? 'There' : showWeight(toGo, wu)) : '–'} unit={toGo != null && toGo >= 0.2 ? `${wu} to go` : undefined}
              foot={toGo == null ? `Goal ${showWeight(target, wu)} ${wu}` : toGo < 0.2 ? 'Goal weight reached' : eta != null ? `About ${plural(Math.max(1, eta), 'week')} at this pace` : rate == null ? `Goal ${showWeight(target, wu)} ${wu}` : 'Not closing in at this pace'} />
          ) : (
            <Stat label="BMI" value={bodyMass != null ? fmtNum(bodyMass, 1) : '–'} foot={bodyMass != null ? 'From height and weight' : client.heightCm ? 'No weigh-in yet' : 'Add height to the profile'} />
          )}
        </Card>
      </div>

      <section class="stack stack-12">
        <SecHead title="Weight" eyebrow={`In ${wu}`} action={weighIns.length ? <Seg label="Period" value={range} onChange={setRange} options={RANGES} /> : null} />
        <Card class="stack stack-16">
          {weighIns.length ? (
            <>
              <LineChart label={`Body weight in ${wu} over ${RANGE_WORDS[range]}`} series={series} height={230}
                xFormat={xDate} yFormat={v => fmtNum(v, 1)}
                target={target ? { y: round(kgTo(target, wu), 1), label: `Goal ${showWeight(target, wu)} ${wu}` } : null}
                empty={<span class="t-small faint">No weigh-ins in {RANGE_WORDS[range]}. Try a longer period.</span>} />
              <div class="pg-facts">
                {first ? <span><span class="faint">Start</span> <span class="strong num">{showWeight(first.weightKg, wu)} {wu}</span> <span class="faint">· {fmtDate(first.date)}</span></span> : null}
                {inRange != null && range !== 'all' ? <span><span class="faint">This period</span> <span class="strong num">{signed(inRange, 1)} {wu}</span></span> : null}
                {target && bodyMass != null ? <span><span class="faint">BMI</span> <span class="strong num">{fmtNum(bodyMass, 1)}</span></span> : null}
                {client.stats.bodyFat ? <span><span class="faint">Body fat</span> <span class="strong num">{fmtNum(client.stats.bodyFat, 1)}%</span></span> : null}
                <span><span class="faint">Weigh-ins</span> <span class="strong num">{weighIns.length}</span></span>
              </div>
            </>
          ) : (
            <Empty art={<Dunes />} title="No weigh-ins yet" action={<Button variant="primary" onClick={() => openCheckIn(client)}><Scale size={16} />First check-in</Button>}>
              Record a weight and the trend, the weekly rate and the time to goal appear here.
            </Empty>
          )}
        </Card>
      </section>
    </>
  );
}

// ------------------------------------------------------------------ measurements

type MeasureId = MeasureKey | 'bodyFat';

function MeasureSection({ client, body, order }: { client: Client; body: BodyEntry[]; order: number }) {
  const lu = useStore(s => s.settings.lengthUnit);
  const rows = useMemo(() => {
    const out: { id: MeasureId; label: string; pts: { date: ISODate; value: number }[] }[] = [];
    for (const k of MEASURES) {
      const pts = lastPerDay(measureSeries(body, k));
      if (pts.length) out.push({ id: k, label: MEASURE_LABEL[k], pts });
    }
    const fat = lastPerDay(body.filter(e => e.bodyFat).map(e => ({ date: e.date, value: e.bodyFat! })));
    if (fat.length) out.push({ id: 'bodyFat', label: 'Body fat', pts: fat });
    return out;
  }, [body]);
  const [pick, setPick] = useState<MeasureId | null>(null);
  const sel = rows.find(r => r.id === pick) ?? rows.find(r => r.id === 'waist') ?? rows[0];
  const show = (id: MeasureId, v: number): string => (id === 'bodyFat' ? fmtNum(v, 1) : showLength(v, lu));
  const unitOf = (id: MeasureId): string => (id === 'bodyFat' ? '%' : lu);
  const conv = (id: MeasureId, v: number): number => (id === 'bodyFat' ? v : round(cmTo(v, lu), 1));

  return (
    <section class="stack stack-12 pg-sec" style={`--o:${order}`}>
      <SecHead title="Measurements" action={rows.length > 1 && sel ? (
        <Select small class="pg-pick" aria-label="Measurement to chart" value={sel.id} onChange={v => setPick(v)} options={rows.map(r => [r.id, r.label] as const)} />
      ) : null} />
      {sel ? (
        <Card class="stack stack-16">
          <LineChart label={`${sel.label} in ${unitOf(sel.id)}`} height={190}
            series={[{ id: sel.id, label: sel.label, color: SERIES[1], points: sel.pts.map(p => ({ x: dayNum(p.date), y: conv(sel.id, p.value) })), dots: true, area: true }]}
            xFormat={xDate} yFormat={v => fmtNum(v, 1)} />
          <table class="pg-table">
            <caption class="sr-only">First and latest measurement for each body part</caption>
            <thead>
              <tr><th scope="col">Measure</th><th scope="col">First</th><th scope="col">Latest</th><th scope="col">Change</th></tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const a = r.pts[0], b = r.pts[r.pts.length - 1];
                const change = r.pts.length > 1 ? conv(r.id, b.value) - conv(r.id, a.value) : null;
                return (
                  <tr key={r.id} class={cx(r.id === sel.id && 'pg-table__on')}>
                    <th scope="row"><button type="button" class="pg-table__name" aria-pressed={r.id === sel.id ? 'true' : 'false'} onClick={() => setPick(r.id)}>{r.label}</button></th>
                    <td class="num">{show(r.id, a.value)}<span class="faint"> {unitOf(r.id)}</span></td>
                    <td class="num strong">{show(r.id, b.value)}<span class="faint"> {unitOf(r.id)}</span></td>
                    <td>{change != null ? <Delta value={change} unit={unitOf(r.id)} better={r.id === 'bodyFat' && client.goalType === 'fat_loss' ? 'down' : 'none'} /> : <span class="faint t-micro">One entry</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <span class="t-micro faint">First taken {fmtDate(sel.pts[0].date)} · latest {fmtDate(sel.pts[sel.pts.length - 1].date)}. Tap a row to chart it.</span>
        </Card>
      ) : (
        <Card sunk><p class="muted">No measurements yet. Add waist, hips, chest or any other tape measure in a check-in and they are charted here.</p></Card>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ strength

const METRIC: Record<ExMode, { label: string; short: string }> = {
  weight: { label: 'Estimated one-rep max', short: 'Est. 1RM' },
  bodyweight: { label: 'Most reps in a set', short: 'Best reps' },
  time: { label: 'Longest hold', short: 'Longest' },
  cardio: { label: 'Longest effort', short: 'Longest' },
};

function StrengthSection({ cd, logs, order }: { cd: ClientData; logs: WorkoutLog[]; order: number }) {
  const wu = useStore(s => s.settings.weightUnit);
  const options = useMemo(() => exercisesLogged(cd), [cd.records]);
  const [pick, setPick] = useState<string | null>(null);
  const exId = pick && options.some(o => o.id === pick) ? pick : options[0]?.id;
  const rec = exId ? cd.records.byExercise[exId] : undefined;
  const mode: ExMode = rec?.mode ?? 'weight';

  const points = useMemo(() => {
    if (!exId) return [];
    const by = new Map<ISODate, { date: ISODate; y: number; text: string }>();
    for (const p of exerciseHistory(logs, exId)) {
      const y = mode === 'weight' ? kgTo(p.e1rm, wu) : mode === 'bodyweight' ? p.reps : p.seconds;
      if (!(y > 0)) continue;
      const top = p.top;
      const text = mode === 'weight' ? `${showLoad(top?.w, wu)} ${wu} × ${top?.r ?? 0}` : mode === 'bodyweight' ? `${p.reps} reps${top?.w ? ` + ${showLoad(top.w, wu)} ${wu}` : ''}` : fmtClock(p.seconds);
      const prev = by.get(p.date);
      if (!prev || y > prev.y) by.set(p.date, { date: p.date, y: round(y, 1), text });
    }
    return Array.from(by.values()).sort((a, b) => (a.date < b.date ? -1 : 1));
  }, [logs, exId, mode, wu]);

  const best = useMemo(() => Object.entries(cd.records.byExercise)
    .filter(([, r]) => r.mode === 'weight' && r.bestE1rm && r.bestWeight)
    .sort((a, b) => b[1].bestE1rm!.v - a[1].bestE1rm!.v).slice(0, 5), [cd.records]);

  const yFormat = (v: number): string => (mode === 'weight' ? fmtNum(v, 0) : mode === 'bodyweight' ? fmtNum(v, 0) : fmtClock(v));
  const change = points.length > 1 ? points[points.length - 1].y - points[0].y : null;

  return (
    <section class="stack stack-12 pg-sec" style={`--o:${order}`}>
      <SecHead title="Strength" action={options.length > 1 && exId ? (
        <Select small class="pg-pick" aria-label="Exercise to chart" value={exId} onChange={v => setPick(v)} options={options.map(o => [o.id, o.name] as const)} />
      ) : null} />
      {exId && rec ? (
        <Card class="stack stack-16">
          <div class="rowx rowx-8 rowx--between rowx--wrap">
            <div class="stack stack-4" style={{ minWidth: 0 }}>
              <span class="strong truncate">{rec.name}</span>
              <span class="t-small faint">{METRIC[mode].label}{mode === 'weight' ? `, ${wu}` : ''} · logged {plural(rec.count, 'time')}</span>
            </div>
            {change != null && mode !== 'time' && mode !== 'cardio' ? <Delta value={change} unit={mode === 'weight' ? wu : 'reps'} dp={mode === 'weight' ? 1 : 0} better="up" /> : null}
          </div>
          <LineChart label={`${rec.name}: ${METRIC[mode].label.toLowerCase()}`} height={190}
            series={[{ id: exId, label: METRIC[mode].short, color: SERIES[3], points: points.map(p => ({ x: dayNum(p.date), y: p.y })), dots: true, area: true }]}
            xFormat={xDate} yFormat={yFormat}
            empty={<span class="t-small faint">Log this exercise again to see a line.</span>} />
          <div class="pg-trio">
            {mode === 'weight' ? (
              <>
                <Stat small label="Heaviest set" value={rec.bestWeight ? `${showLoad(rec.bestWeight.v, wu)} ${wu} × ${rec.bestWeight.reps}` : '–'} foot={rec.bestWeight ? fmtDate(rec.bestWeight.date) : undefined} />
                <Stat small label="Best est. 1RM" value={rec.bestE1rm ? showLoad(rec.bestE1rm.v, wu) : '–'} unit={rec.bestE1rm ? wu : undefined} foot={rec.bestE1rm ? fmtDate(rec.bestE1rm.date) : undefined} />
              </>
            ) : mode === 'bodyweight' ? (
              <Stat small label="Most reps" value={rec.bestReps ? fmtNum(rec.bestReps.v) : '–'} foot={rec.bestReps ? fmtDate(rec.bestReps.date) : undefined} />
            ) : (
              <Stat small label="Longest" value={rec.bestTime ? fmtClock(rec.bestTime.v) : '–'} foot={rec.bestTime ? fmtDate(rec.bestTime.date) : undefined} />
            )}
            <Stat small label="Last time" value={points.length ? points[points.length - 1].text : '–'} foot={points.length ? relDay(points[points.length - 1].date) : undefined} />
          </div>
          {best.length > 1 ? (
            <div class="stack stack-8">
              <span class="eyebrow">Best lifts</span>
              <div class="list">
                {best.map(([id, r]) => (
                  <button key={id} type="button" class={cx('row row--click pg-lift', id === exId && 'pg-lift--on')} aria-pressed={id === exId ? 'true' : 'false'} onClick={() => setPick(id)}>
                    <span class="row__icon"><Trophy size={17} /></span>
                    <span class="row__body">
                      <span class="row__title">{r.name}</span>
                      <span class="row__sub">{showLoad(r.bestWeight!.v, wu)} {wu} × {r.bestWeight!.reps} · {fmtDate(r.bestWeight!.date)}</span>
                    </span>
                    <span class="stack stack-4 pg-lift__end"><span class="strong num">{showLoad(r.bestE1rm!.v, wu)} {wu}</span><span class="t-micro faint">est. 1RM</span></span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </Card>
      ) : (
        <Card sunk><p class="muted">Nothing lifted yet. Once a session is logged, every exercise gets its own line here.</p></Card>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ weekly volume

function VolumeSection({ logs, order }: { logs: WorkoutLog[]; order: number }) {
  const settings = useStore(s => s.settings);
  const wu = settings.weightUnit;
  const WEEKS = 12;
  const weeks = useMemo(() => {
    const thisWeek = startOfWeek(today(), settings.weekStart);
    return Array.from({ length: WEEKS }, (_, i) => {
      const from = addDays(thisWeek, -7 * (WEEKS - 1 - i)), to = addDays(from, 6);
      const inWeek = logs.filter(l => l.date >= from && l.date <= to);
      return { from, count: inWeek.length, volume: round(kgTo(sum(inWeek.map(l => l.volumeKg || 0)), wu)) };
    });
  }, [logs, settings.weekStart, wu]);
  const total = sum(weeks.map(w => w.count));
  const cur = weeks[weeks.length - 1];
  const activeWeeks = weeks.filter(w => w.count > 0).length;

  return (
    <section class="stack stack-12 pg-sec" style={`--o:${order}`}>
      <SecHead title="Training volume" eyebrow={`${wu} lifted per week`} />
      <Card class="stack stack-12">
        <BarChart label="Volume" height={190}
          bars={weeks.map(w => ({ key: w.from, label: fmtDate(w.from, 'short'), value: w.volume, tip: `Week of ${fmtDate(w.from, 'short')} · ${plural(w.count, 'workout')}` }))}
          yFormat={v => fmtCompact(v)}
          empty={<span class="t-small faint">No workouts logged in the last {WEEKS} weeks.</span>} />
        <div class="pg-facts">
          <span><span class="faint">This week</span> <span class="strong num">{fmtNum(cur.volume)} {wu}</span> <span class="faint">· {plural(cur.count, 'workout')}</span></span>
          <span><span class="faint">{WEEKS}-week average</span> <span class="strong num">{fmtNum(total / WEEKS, 1)}</span> <span class="faint">workouts a week</span></span>
          <span><span class="faint">Weeks trained</span> <span class="strong num">{activeWeeks} of {WEEKS}</span></span>
        </div>
      </Card>
    </section>
  );
}

// ------------------------------------------------------------------ photos

function openPhoto(ref: string, caption: string): void {
  void openSheet(ctl => (
    <SheetFrame title={caption} onClose={() => ctl.close()} bodyClass="pg-light">
      <Photo photo={ref} alt={caption} class="pg-light__img" />
    </SheetFrame>
  ), { tall: true, wide: true });
}

function ComparePane({ entry, pose, wu }: { entry: BodyEntry | undefined; pose: Pose; wu: 'kg' | 'lb' }) {
  const p = entry?.photos?.find(x => x.pose === pose);
  return (
    <figure class="pg-compare__pane">
      {entry && p ? (
        <button type="button" class="pg-compare__frame" aria-label={`Open ${POSE_LABEL[pose].toLowerCase()} photo from ${fmtDate(entry.date, 'long')}`} onClick={() => openPhoto(p.ref, `${POSE_LABEL[pose]} · ${fmtDate(entry.date)}`)}>
          <Photo photo={p.ref} alt={`${POSE_LABEL[pose]} photo, ${fmtDate(entry.date, 'long')}`} />
        </button>
      ) : (
        <div class="pg-compare__frame pg-compare__frame--none"><Camera size={20} /><span class="t-micro">No {POSE_LABEL[pose].toLowerCase()} photo</span></div>
      )}
      <figcaption class="t-micro faint">{entry ? `${fmtDate(entry.date)}${entry.weightKg ? ` · ${showWeight(entry.weightKg, wu)} ${wu}` : ''}` : ''}</figcaption>
    </figure>
  );
}

function PhotoSection({ client, body, order }: { client: Client; body: BodyEntry[]; order: number }) {
  const wu = useStore(s => s.settings.weightUnit);
  const withPhotos = useMemo(() => body.filter(e => e.photos?.length).reverse(), [body]);
  const [pose, setPose] = useState<Pose>('front');
  const [aId, setA] = useState<string | null>(null);
  const [bId, setB] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const can = photosAvailable();

  const posesHeld = POSES.filter(p => withPhotos.some(e => e.photos!.some(x => x.pose === p)));
  const activePose = posesHeld.includes(pose) ? pose : posesHeld[0] ?? 'front';
  const forPose = withPhotos.filter(e => e.photos!.some(x => x.pose === activePose));
  const a = forPose.find(e => e.id === aId) ?? forPose[forPose.length - 1];
  const b = forPose.find(e => e.id === bId) ?? forPose[0];
  const opts = forPose.map(e => [e.id, fmtDate(e.date)] as const);
  const shown = all ? withPhotos : withPhotos.slice(0, 4);
  const lost = a && b && a !== b && a.weightKg && b.weightKg ? kgTo(b.weightKg, wu) - kgTo(a.weightKg, wu) : null;

  return (
    <section class="stack stack-12 pg-sec" style={`--o:${order}`}>
      <SecHead title="Photos" action={can && withPhotos.length ? <Button size="sm" variant="soft" onClick={() => openCheckIn(client)}><Camera size={15} />Add</Button> : null} />
      {!can ? (
        <Card sunk><p class="muted">Photos are not available in this view. Weight, measurements and notes still work as usual.</p></Card>
      ) : withPhotos.length === 0 ? (
        <Card sunk class="stack stack-12">
          <p class="muted">No photos yet. Add a front, side and back photo in a check-in to compare them side by side later.</p>
          <div><Button size="sm" onClick={() => openCheckIn(client)}><Camera size={15} />Add photos</Button></div>
        </Card>
      ) : (
        <Card class="stack stack-16">
          {forPose.length >= 2 ? (
            <div class="stack stack-12">
              <div class="rowx rowx-8 rowx--between rowx--wrap">
                <span class="eyebrow">Side by side</span>
                {posesHeld.length > 1 ? <Seg label="Pose" value={activePose} onChange={setPose} options={posesHeld.map(p => ({ value: p, label: POSE_LABEL[p] }))} /> : null}
              </div>
              <div class="pg-compare">
                <div class="stack stack-8">
                  <Select small aria-label="Earlier photo" value={a!.id} onChange={setA} options={opts} />
                  <ComparePane entry={a} pose={activePose} wu={wu} />
                </div>
                <div class="stack stack-8">
                  <Select small aria-label="Later photo" value={b!.id} onChange={setB} options={opts} />
                  <ComparePane entry={b} pose={activePose} wu={wu} />
                </div>
              </div>
              {a && b && a !== b ? (
                <span class="t-small muted">
                  {plural(Math.abs(diffDays(a.date, b.date)), 'day')} apart{lost != null && Math.abs(lost) >= 0.05 ? ` · ${signed(lost, 1)} ${wu}` : ''}
                </span>
              ) : null}
              <div class="hr" />
            </div>
          ) : null}
          <div class="stack stack-16">
            {shown.map(e => (
              <div key={e.id} class="stack stack-8">
                <div class="rowx rowx-8 rowx--between">
                  <span class="strong t-small">{fmtDate(e.date, 'medium')}</span>
                  <span class="t-micro faint">{e.weightKg ? `${showWeight(e.weightKg, wu)} ${wu}` : relDay(e.date)}</span>
                </div>
                <div class="pg-photos">
                  {POSES.flatMap(p => e.photos!.filter(x => x.pose === p)).map(p => (
                    <button key={p.ref} type="button" class="pg-thumb" aria-label={`Open ${POSE_LABEL[p.pose].toLowerCase()} photo from ${fmtDate(e.date, 'long')}`} onClick={() => openPhoto(p.ref, `${POSE_LABEL[p.pose]} · ${fmtDate(e.date)}`)}>
                      <Photo photo={p.ref} alt={`${POSE_LABEL[p.pose]} photo, ${fmtDate(e.date, 'long')}`} />
                      <span class="pg-thumb__tag">{POSE_LABEL[p.pose]}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {withPhotos.length > 4 ? <button type="button" class="linkrow" onClick={() => setAll(v => !v)}>{all ? 'Show fewer' : `Show all ${withPhotos.length} dates`}<ChevronRight size={16} /></button> : null}
        </Card>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ history

function HistorySection({ client, body, order }: { client: Client; body: BodyEntry[]; order: number }) {
  const wu = useStore(s => s.settings.weightUnit);
  const [all, setAll] = useState(false);
  const newest = useMemo(() => [...body].reverse(), [body]);
  const shown = all ? newest : newest.slice(0, 6);
  const prevWeight = (e: BodyEntry): number | null => {
    const i = body.indexOf(e);
    for (let j = i - 1; j >= 0; j--) if (body[j].weightKg) return body[j].weightKg!;
    return null;
  };
  const remove = async (e: BodyEntry) => {
    if (!(await confirm({ title: 'Delete this check-in?', body: `${fmtDate(e.date, 'long')}. Its measurements and photos are removed too.`, danger: true }))) return;
    try { await deleteBodyEntry(client.id, e); toast('Check-in deleted'); } catch { toast('Some photos could not be removed.', { tone: 'bad' }); }
  };
  const more = (e: BodyEntry) => menu({
    title: fmtDate(e.date, 'long'),
    items: [
      { label: 'Edit', icon: <Pencil size={18} />, run: () => openCheckIn(client, e) },
      { label: 'Delete', icon: <Trash2 size={18} />, danger: true, run: () => void remove(e) },
    ],
  });

  return (
    <section class="stack stack-12 pg-sec" style={`--o:${order}`}>
      <SecHead title="Check-ins" action={newest.length ? <span class="t-small faint">{plural(newest.length, 'entry', 'entries')}</span> : null} />
      {newest.length ? (
        <Card flush>
          <div class="list">
            {shown.map(e => {
              const prev = e.weightKg ? prevWeight(e) : null;
              const d = e.weightKg && prev != null ? kgTo(e.weightKg, wu) - kgTo(prev, wu) : null;
              return (
                <div key={e.id} class="row pg-entry">
                  <button type="button" class="pg-entry__main" onClick={() => openCheckIn(client, e)}>
                    <span class="row__body">
                      <span class="row__title">{relDay(e.date)}</span>
                      <span class="row__sub">{entrySummary(e, wu)}</span>
                      {e.note ? <span class="row__sub pg-entry__note">{e.note}</span> : null}
                    </span>
                    {d != null && Math.abs(d) >= 0.05 ? <Delta value={d} unit={wu} better={betterFor(client)} /> : null}
                  </button>
                  <IconBtn label={`Options for the check-in of ${fmtDate(e.date, 'long')}`} size="sm" onClick={() => more(e)}><Ellipsis size={18} /></IconBtn>
                </div>
              );
            })}
          </div>
          {newest.length > 6 ? (
            <button type="button" class="pg-more" onClick={() => setAll(v => !v)}>{all ? 'Show fewer' : `Show all ${newest.length}`}</button>
          ) : null}
        </Card>
      ) : (
        <Card sunk><p class="muted">No check-ins yet. A check-in holds a weight, tape measurements, photos and a note for one date.</p></Card>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ export

const csvCell = (v: string | number | null | undefined): string => {
  if (v == null || v === '') return '';
  if (typeof v === 'number') return String(v);
  // Text that a spreadsheet could read as a formula is written as plain text.
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function exportCheckIns(client: Client, body: BodyEntry[]): Promise<void> {
  const { weightUnit: wu, lengthUnit: lu } = getState().settings;
  const head = ['Date', `Weight (${wu})`, 'Body fat (%)', ...MEASURES.map(k => `${MEASURE_LABEL[k]} (${lu})`), 'Photos', 'Note'];
  const lines = [head.map(csvCell).join(',')];
  for (const e of body) {
    lines.push([
      e.date,
      e.weightKg ? round(kgTo(e.weightKg, wu), 1) : null,
      e.bodyFat ?? null,
      ...MEASURES.map(k => (e.measures?.[k] ? round(cmTo(e.measures[k]!, lu), 1) : null)),
      e.photos?.length ?? 0,
      e.note ?? '',
    ].map(csvCell).join(','));
  }
  const slug = client.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'client';
  const outcome = await saveFile(`${slug}-check-ins-${today()}.csv`, '﻿' + lines.join('\r\n') + '\r\n', 'text/csv;charset=utf-8');
  if (outcome === 'saved') toast('Check-ins exported');
  else if (outcome === 'unavailable') toast('Saving files is not available here', { tone: 'bad' });
}

// ------------------------------------------------------------------ the tab

export function ClientProgress({ client }: { client: Client }) {
  const cd = useStore(s => s.clientData[client.id]);
  const body = useMemo(() => bodyOf(cd), [cd?.body]);
  const logs = useMemo(() => logsOf(cd), [cd?.workouts]);
  const [exporting, setExporting] = useState(false);
  // All-time charts need the months the profile did not open with.
  useEffect(() => { void ensureAllWorkouts(client.id).catch(() => {}); }, [client.id]);
  if (!cd) return null;

  const nothing = !body.length && !logs.length;
  const doExport = async () => {
    setExporting(true);
    try { await exportCheckIns(client, body); } finally { setExporting(false); }
  };

  return (
    <div class="stack stack-24">
      <div class="pg-bar">
        <Button variant="primary" onClick={() => openCheckIn(client)}><Scale size={16} />New check-in</Button>
        <AiOnly><Button onClick={() => openBrief(client, 'progress')}><Sparkles size={16} />Progress summary</Button></AiOnly>
        {body.length ? <Button variant="ghost" busy={exporting} onClick={() => void doExport()}><Download size={16} />Export CSV</Button> : null}
      </div>

      {nothing ? (
        <Empty art={<Vessel />} title="Progress starts with a check-in" action={<Button variant="primary" onClick={() => openCheckIn(client)}><Scale size={16} />First check-in</Button>}>
          Weight, tape measurements and photos are charted here, next to strength and training volume from logged sessions.
        </Empty>
      ) : (
        <>
          <WeightSection client={client} body={body} />
          <div class="pg-cols">
            <div class="pg-col">
              <MeasureSection client={client} body={body} order={1} />
              <HistorySection client={client} body={body} order={5} />
            </div>
            <div class="pg-col">
              <StrengthSection cd={cd} logs={logs} order={2} />
              <VolumeSection logs={logs} order={3} />
              <PhotoSection client={client} body={body} order={4} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
