/**
 * Charts, drawn as plain SVG.
 *
 * House rules: one axis per chart; thin marks (2px lines, bars ≤ 24px with a rounded data end and a square
 * baseline); a recessive hairline grid; dashes only for targets; a legend whenever there are two or more series;
 * hover / touch shows a crosshair or per-bar tooltip; labels use text colours, never the series colour.
 * Series colours come from the validated palette tokens --s1 … --s6 (see styles/tokens.css) in fixed order.
 */

import type { ComponentChildren } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import { clamp } from '../lib/util';
import { cx, useWidth } from './kit';

export const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)'] as const;
/** Macro colours are fixed everywhere: protein, carbs, fat. */
export const MACRO_COLOR = { p: 'var(--s1)', c: 'var(--s2)', f: 'var(--s3)' } as const;

export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!isFinite(min) || !isFinite(max)) return [0, 1];
  if (min === max) { const pad = Math.abs(min) * 0.1 || 1; min -= pad; max += pad; }
  const span = max - min;
  const raw = span / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm >= 5 ? 10 : norm >= 2.5 ? 5 : norm >= 1.5 ? 2.5 : norm >= 1 ? 2 : 1) * mag;
  const start = Math.floor(min / step) * step;
  const out: number[] = [];
  for (let v = start; v <= max + step * 0.999; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

export function Legend({ items }: { items: { label: string; color: string; line?: boolean; dashed?: boolean }[] }) {
  return (
    <div class="legend">
      {items.map(i => (
        <span key={i.label} class="legend__item">
          <span class={cx('swatch', i.line && 'swatch--line')} style={i.dashed ? { background: `repeating-linear-gradient(90deg, ${i.color} 0 4px, transparent 4px 7px)` } : { background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

interface Tip { x: number; y: number; title: string; rows: { label: string; value: string; color?: string }[]; }

function Tooltip({ tip, width }: { tip: Tip | null; width: number }) {
  if (!tip) return null;
  const left = clamp(tip.x, 70, Math.max(70, width - 70));
  return (
    <div class="chart__tip" style={{ left, top: Math.max(0, tip.y) }} role="status">
      <div class="chart__tip-title">{tip.title}</div>
      {tip.rows.map(r => (
        <div key={r.label} class="chart__tip-row">
          {r.color ? <span class="swatch" style={{ background: r.color }} /> : null}
          <span class="grow">{r.label}</span>
          <span class="strong num">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ line chart

export interface LinePoint { x: number; y: number; }
export interface LineSeries { id: string; label: string; color: string; points: LinePoint[]; area?: boolean; faint?: boolean; dots?: boolean; }

export interface LineChartProps {
  /** what the chart shows, for screen readers */
  label: string;
  series: LineSeries[];
  height?: number;
  xFormat: (x: number) => string;
  yFormat: (y: number) => string;
  /** a dashed reference line (a goal, a target) */
  target?: { y: number; label: string } | null;
  yDomain?: [number, number];
  /** start the value axis at zero */
  zero?: boolean;
  xTickCount?: number;
  legend?: boolean;
  empty?: ComponentChildren;
}

export function LineChart({ label, series, height = 200, xFormat, yFormat, target, yDomain, zero, xTickCount = 4, legend, empty }: LineChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = series.filter(s => s.points.length > 0);
  const xs = useMemo(() => Array.from(new Set(live.flatMap(s => s.points.map(p => p.x)))).sort((a, b) => a - b), [series]);
  const m = { l: 40, r: 14, t: 10, b: 24 };
  const W = Math.max(0, width), H = height;
  const iw = Math.max(1, W - m.l - m.r), ih = Math.max(1, H - m.t - m.b);

  const geom = useMemo(() => {
    const ys = live.flatMap(s => s.points.map(p => p.y));
    if (target) ys.push(target.y);
    let lo = yDomain ? yDomain[0] : Math.min(...ys), hi = yDomain ? yDomain[1] : Math.max(...ys);
    if (!yDomain) { const pad = (hi - lo) * 0.12 || Math.abs(hi) * 0.05 || 1; lo -= pad; hi += pad; if (zero) lo = Math.min(0, lo + pad); if (lo < 0 && Math.min(...ys) >= 0) lo = 0; }
    const ticks = niceTicks(lo, hi, 3);
    lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
    const x0 = xs[0] ?? 0, x1 = xs[xs.length - 1] ?? 1;
    const sx = (x: number) => m.l + (x1 === x0 ? iw / 2 : ((x - x0) / (x1 - x0)) * iw);
    const sy = (y: number) => m.t + ih - ((y - lo) / (hi - lo || 1)) * ih;
    return { lo, hi, ticks, sx, sy, x0, x1 };
  }, [series, W, H, target?.y, yDomain?.[0], yDomain?.[1], zero]);

  if (!live.length || !xs.length) return <div ref={ref} class="chart chart--empty" style={{ height }}>{empty ?? <span class="t-small faint">Nothing to chart yet</span>}</div>;

  const { sx, sy, ticks, x0, x1 } = geom;
  const xTicks = xs.length <= xTickCount ? xs : Array.from({ length: xTickCount }, (_, i) => x0 + ((x1 - x0) * i) / (xTickCount - 1));
  const path = (pts: LinePoint[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
  const hx = hover != null ? xs[hover] : null;

  const onMove = (e: PointerEvent) => {
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const px = e.clientX - rect.left;
    let best = 0, bd = Infinity;
    xs.forEach((x, i) => { const d = Math.abs(sx(x) - px); if (d < bd) { bd = d; best = i; } });
    if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
    setHover(best);
  };
  const onLeave = (e: PointerEvent) => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setHover(null), e.pointerType === 'mouse' ? 0 : 1800);
  };

  const tip: Tip | null = hx == null ? null : {
    x: sx(hx), y: 0, title: xFormat(hx),
    rows: live.map(s => { const p = s.points.find(q => q.x === hx); return p ? { label: s.label, value: yFormat(p.y), color: s.color } : null; }).filter((r): r is NonNullable<typeof r> => !!r),
  };

  return (
    <div class="chart-wrap">
      {(legend ?? live.length > 1) || target ? (
        <Legend items={[...live.map(s => ({ label: s.label, color: s.color, line: true })), ...(target ? [{ label: target.label, color: 'var(--ink-3)', line: true, dashed: true }] : [])]} />
      ) : null}
      <div ref={ref} class="chart" style={{ height }}>
        {W > 0 ? (
          <svg width={W} height={H} role="img" aria-label={label} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={onLeave} style={{ touchAction: 'pan-y' }}>
            {ticks.map(t => (
              <g key={t}>
                <line class="chart__grid" x1={m.l} x2={W - m.r} y1={sy(t)} y2={sy(t)} />
                <text class="chart__tick" x={m.l - 8} y={sy(t)} text-anchor="end" dominant-baseline="middle">{yFormat(t)}</text>
              </g>
            ))}
            {xTicks.map((t, i) => (
              <text key={i} class="chart__tick" x={sx(t)} y={H - 6} text-anchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}>{xFormat(Math.round(t))}</text>
            ))}
            {target ? <line class="chart__target" x1={m.l} x2={W - m.r} y1={sy(target.y)} y2={sy(target.y)} /> : null}
            {live.map(s => s.area && s.points.length > 1 ? (
              <path key={s.id + 'a'} d={`${path(s.points)}L${sx(s.points[s.points.length - 1].x).toFixed(1)},${m.t + ih}L${sx(s.points[0].x).toFixed(1)},${m.t + ih}Z`} style={{ fill: s.color }} opacity={0.1} />
            ) : null)}
            {live.map(s => (
              <path key={s.id} class="chart__line" d={path(s.points)} style={{ stroke: s.color }} opacity={s.faint ? 0.45 : 1} stroke-width={s.faint ? 1.5 : 2} />
            ))}
            {live.map(s => s.dots && s.points.length <= 40 ? s.points.map(p => (
              <circle key={s.id + p.x} cx={sx(p.x)} cy={sy(p.y)} r={2.5} style={{ fill: s.color }} opacity={s.faint ? 0.45 : 1} />
            )) : null)}
            {live.map(s => {
              if (s.faint) return null;
              const p = s.points[s.points.length - 1];
              return <circle key={s.id + 'e'} class="chart__dot" cx={sx(p.x)} cy={sy(p.y)} r={4.5} style={{ fill: s.color }} />;
            })}
            {hx != null ? (
              <g pointer-events="none">
                <line class="chart__cross" x1={sx(hx)} x2={sx(hx)} y1={m.t} y2={m.t + ih} />
                {live.map(s => { const p = s.points.find(q => q.x === hx); return p ? <circle key={s.id} class="chart__dot" cx={sx(p.x)} cy={sy(p.y)} r={5} style={{ fill: s.color }} /> : null; })}
              </g>
            ) : null}
          </svg>
        ) : null}
        <Tooltip tip={tip} width={W} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ bar chart

export interface BarSegment { label: string; value: number; color: string; }
export interface BarDatum { key: string; label: string; value: number; color?: string; muted?: boolean; segments?: BarSegment[]; tip?: string; }

export interface BarChartProps {
  label: string;
  bars: BarDatum[];
  height?: number;
  yFormat: (y: number) => string;
  target?: { y: number; label: string } | null;
  /** names for the legend when bars are stacked */
  legend?: { label: string; color: string }[];
  selected?: string | null;
  onSelect?: (key: string) => void;
  /** show every nth x label (auto when omitted) */
  labelEvery?: number;
  empty?: ComponentChildren;
}

function barPath(x: number, y: number, w: number, h: number, r: number): string {
  if (h <= 0) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export function BarChart({ label, bars, height = 180, yFormat, target, legend, selected, onSelect, labelEvery, empty }: BarChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<string | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const m = { l: 40, r: 6, t: 10, b: 24 };
  const W = Math.max(0, width), H = height;
  const iw = Math.max(1, W - m.l - m.r), ih = Math.max(1, H - m.t - m.b);
  const max = Math.max(1, ...bars.map(b => b.value), target?.y ?? 0);
  const ticks = niceTicks(0, max * 1.05, 3);
  const hi = ticks[ticks.length - 1];
  const sy = (v: number) => m.t + ih - (v / hi) * ih;
  const band = iw / Math.max(1, bars.length);
  const bw = Math.max(2, Math.min(24, band - 2));
  const every = labelEvery ?? Math.max(1, Math.ceil(bars.length / Math.max(1, Math.floor(iw / 44))));

  if (!bars.some(b => b.value > 0)) return <div ref={ref} class="chart chart--empty" style={{ height }}>{empty ?? <span class="t-small faint">Nothing to chart yet</span>}</div>;

  const show = (key: string | null, pointerType = 'mouse') => {
    if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
    if (key == null) hideTimer.current = setTimeout(() => setHover(null), pointerType === 'mouse' ? 0 : 1800);
    else setHover(key);
  };
  const hb = hover ? bars.find(b => b.key === hover) : null;
  const hi2 = hb ? bars.indexOf(hb) : -1;
  const tip: Tip | null = hb ? {
    x: m.l + band * hi2 + band / 2, y: 0, title: hb.tip ?? hb.label,
    rows: hb.segments?.length ? [...hb.segments.map(s => ({ label: s.label, value: yFormat(s.value), color: s.color })), { label: 'Total', value: yFormat(hb.value) }] : [{ label: label, value: yFormat(hb.value) }],
  } : null;

  return (
    <div class="chart-wrap">
      {legend?.length || target ? <Legend items={[...(legend ?? []), ...(target ? [{ label: target.label, color: 'var(--ink-3)', line: true, dashed: true }] : [])]} /> : null}
      <div ref={ref} class="chart" style={{ height }}>
        {W > 0 ? (
          <svg width={W} height={H} role="img" aria-label={label} onPointerLeave={e => show(null, e.pointerType)} style={{ touchAction: 'pan-y' }}>
            {ticks.map(t => (
              <g key={t}>
                <line class="chart__grid" x1={m.l} x2={W - m.r} y1={sy(t)} y2={sy(t)} />
                <text class="chart__tick" x={m.l - 8} y={sy(t)} text-anchor="end" dominant-baseline="middle">{yFormat(t)}</text>
              </g>
            ))}
            {bars.map((b, i) => {
              const x = m.l + band * i + (band - bw) / 2;
              const dim = (hover && hover !== b.key) || (selected != null && selected !== b.key && !hover);
              let acc = 0;
              const segs = b.segments?.filter(s => s.value > 0) ?? [];
              return (
                <g key={b.key} opacity={dim ? 0.55 : 1}>
                  {segs.length ? segs.map((s, si) => {
                    const y1 = sy(acc + s.value), y0 = sy(acc);
                    acc += s.value;
                    const top = si === segs.length - 1;
                    const gap = si === 0 ? 0 : 2;
                    const h = Math.max(0, y0 - y1 - gap);
                    return top ? <path key={s.label} d={barPath(x, y1, bw, h, 4)} style={{ fill: s.color }} /> : <rect key={s.label} x={x} y={y1} width={bw} height={h} style={{ fill: s.color }} />;
                  }) : b.value > 0 ? <path d={barPath(x, sy(b.value), bw, sy(0) - sy(b.value), 4)} style={{ fill: b.muted ? 'var(--s-muted)' : b.color ?? 'var(--ink)' }} /> : null}
                  {i % every === 0 || b.key === selected ? <text class={cx('chart__tick', b.key === selected && 'chart__tick--on')} x={m.l + band * i + band / 2} y={H - 6} text-anchor="middle">{b.label}</text> : null}
                  <rect x={m.l + band * i} y={m.t} width={band} height={ih + m.b} fill="transparent"
                    onPointerEnter={e => show(b.key, e.pointerType)} onPointerDown={e => show(b.key, e.pointerType)} onClick={() => onSelect?.(b.key)} style={onSelect ? { cursor: 'pointer' } : undefined} />
                </g>
              );
            })}
            <line class="chart__axis" x1={m.l} x2={W - m.r} y1={sy(0)} y2={sy(0)} />
            {target ? <line class="chart__target" x1={m.l} x2={W - m.r} y1={sy(target.y)} y2={sy(target.y)} pointer-events="none" /> : null}
          </svg>
        ) : null}
        <Tooltip tip={tip} width={W} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ small figures

/** A tiny trend line with an end dot, for stat tiles and list rows. */
export function Spark({ values, color = 'var(--ink)', width = 84, height = 28, label }: { values: number[]; color?: string; width?: number; height?: number; label?: string }) {
  if (values.length < 2) return <svg width={width} height={height} aria-hidden="true" />;
  const lo = Math.min(...values), hi = Math.max(...values);
  const sx = (i: number) => 3 + (i / (values.length - 1)) * (width - 8);
  const sy = (v: number) => height - 4 - ((v - lo) / (hi - lo || 1)) * (height - 8);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${sx(i).toFixed(1)},${sy(v).toFixed(1)}`).join('');
  return (
    <svg class="spark" width={width} height={height} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'}>
      <path d={d} fill="none" style={{ stroke: color }} stroke-width={1.75} stroke-linecap="round" stroke-linejoin="round" />
      <circle cx={sx(values.length - 1)} cy={sy(values[values.length - 1])} r={3} style={{ fill: color }} />
    </svg>
  );
}

/** Protein / carbs / fat as one horizontal bar split by calories, with its legend. */
export function MacroBar({ p, c, f, showLegend = true }: { p: number; c: number; f: number; showLegend?: boolean }) {
  const kp = p * 4, kc = c * 4, kf = f * 9;
  const total = kp + kc + kf;
  const parts = [
    { key: 'p', label: 'Protein', g: p, k: kp, color: MACRO_COLOR.p },
    { key: 'c', label: 'Carbs', g: c, k: kc, color: MACRO_COLOR.c },
    { key: 'f', label: 'Fat', g: f, k: kf, color: MACRO_COLOR.f },
  ];
  return (
    <div class="stack stack-8">
      <div class="macrobar" role="img" aria-label={`Protein ${Math.round(p)} g, carbs ${Math.round(c)} g, fat ${Math.round(f)} g`}>
        {total > 0 ? parts.filter(x => x.k > 0).map(x => <span key={x.key} style={{ flexGrow: x.k, background: x.color }} />) : <span style={{ flexGrow: 1, background: 'var(--wash-2)' }} />}
      </div>
      {showLegend ? (
        <div class="legend">
          {parts.map(x => (
            <span key={x.key} class="legend__item">
              <span class="swatch" style={{ background: x.color }} />
              {x.label} <span class="strong num" style={{ color: 'var(--ink)' }}>{Math.round(x.g)} g</span>
              {total > 0 ? <span class="faint">{Math.round((x.k / total) * 100)}%</span> : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** A calendar-style grid: one column per week, one cell per day, darker for more. */
export function Heat({ weeks, label }: { weeks: { date: string; value: number; title: string }[][]; label: string }) {
  const max = Math.max(1, ...weeks.flat().map(d => d.value));
  return (
    <div class="heat" role="img" aria-label={label}>
      {weeks.map((w, i) => (
        <div key={i} class="heat__col">
          {w.map(d => (
            <span key={d.date} class={cx('heat__cell', d.value > 0 && 'heat__cell--on')} title={d.title}
              style={d.value > 0 ? { opacity: 0.45 + 0.55 * (d.value / max) } : undefined} />
          ))}
        </div>
      ))}
    </div>
  );
}
