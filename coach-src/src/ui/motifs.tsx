/** Line-art motifs: arches, suns, sprigs. They take the current text colour. */

interface P { class?: string; size?: number; }

const base = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2, 'stroke-linecap': 'round' as const, 'stroke-linejoin': 'round' as const };

const rays = (cx: number, cy: number, r1: number, r2: number, n: number, from = Math.PI, to = 2 * Math.PI) =>
  Array.from({ length: n }, (_, i) => {
    const a = from + ((to - from) * i) / (n - 1);
    return <line key={i} x1={cx + Math.cos(a) * r1} y1={cy + Math.sin(a) * r1} x2={cx + Math.cos(a) * r2} y2={cy + Math.sin(a) * r2} />;
  });

/** The app mark: a sun rising inside an arch. */
export function Mark({ class: cls, size = 28 }: P) {
  return (
    <svg class={cls} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" {...base} stroke-width={1.5}>
      <path d="M6 28V14a10 10 0 0 1 20 0v14" />
      <path d="M10.5 28a5.5 5.5 0 0 1 11 0" />
      <path d="M16 19.2v-2.4M11.2 21.4l-1.7-1.7M20.8 21.4l1.7-1.7" />
      <path d="M3.5 28h25" />
    </svg>
  );
}

/** A half sun with long rays. */
export function Sun({ class: cls }: P) {
  return (
    <svg class={cls} viewBox="0 0 200 110" aria-hidden="true" {...base}>
      <path d="M60 100a40 40 0 0 1 80 0" />
      <path d="M74 100a26 26 0 0 1 52 0" />
      <path d="M88 100a12 12 0 0 1 24 0" />
      {rays(100, 100, 48, 82, 13)}
      <path d="M10 100h180" />
    </svg>
  );
}

/** A full sun: rings and rays all round. */
export function SunDisc({ class: cls }: P) {
  return (
    <svg class={cls} viewBox="0 0 200 200" aria-hidden="true" {...base}>
      <circle cx="100" cy="100" r="34" />
      <circle cx="100" cy="100" r="22" />
      {rays(100, 100, 44, 78, 28, 0, 2 * Math.PI * (27 / 28))}
      {rays(100, 100, 84, 92, 28, Math.PI / 28, 2 * Math.PI * (27 / 28) + Math.PI / 28)}
    </svg>
  );
}

/** An arched window with a sun over dunes. */
export function ArchScene({ class: cls }: P) {
  return (
    <svg class={cls} viewBox="0 0 200 260" aria-hidden="true" {...base}>
      <path d="M20 250V100a80 80 0 0 1 160 0v150z" />
      <path d="M32 250V100a68 68 0 0 1 136 0v150" opacity=".5" />
      <circle cx="100" cy="112" r="26" />
      {rays(100, 112, 34, 48, 16, 0, 2 * Math.PI * (15 / 16))}
      <path d="M32 196c22-16 44-16 68 0s46 16 68 0" />
      <path d="M32 218c22-14 44-14 68 0s46 14 68 0" />
      <path d="M32 238c22-12 44-12 68 0s46 12 68 0" opacity=".6" />
    </svg>
  );
}

/** Nested arches. */
export function Arches({ class: cls }: P) {
  return (
    <svg class={cls} viewBox="0 0 200 120" aria-hidden="true" {...base}>
      {[86, 70, 54, 38, 22].map(r => <path key={r} d={`M${100 - r} 116V${100}a${r} ${r} 0 0 1 ${2 * r} 0v16`} opacity={0.35 + (86 - r) / 110} />)}
    </svg>
  );
}

/** A leafy stem. */
export function Sprig({ class: cls }: P) {
  return (
    <svg class={cls} viewBox="0 0 120 200" aria-hidden="true" {...base}>
      <path d="M60 196C58 150 62 96 60 10" />
      {[30, 58, 86, 114, 142].map((y, i) => (
        <g key={y}>
          <path d={`M60 ${y + 18}C${60 - 34 + i * 2} ${y + 12} ${60 - 40 + i * 2} ${y - 8} ${60 - 30 + i * 3} ${y - 18}C${60 - 12} ${y - 12} ${60 - 4} ${y + 4} 60 ${y + 18}z`} />
          <path d={`M60 ${y + 4}C${60 + 34 - i * 2} ${y - 2} ${60 + 40 - i * 2} ${y - 22} ${60 + 30 - i * 3} ${y - 32}C${60 + 12} ${y - 26} ${60 + 4} ${y - 10} 60 ${y + 4}z`} />
        </g>
      ))}
    </svg>
  );
}

/** A vase with three stems. */
export function Vessel({ class: cls }: P) {
  return (
    <svg class={cls} viewBox="0 0 160 200" aria-hidden="true" {...base}>
      <path d="M58 104c-18 14-26 32-26 50 0 24 20 40 48 40s48-16 48-40c0-18-8-36-26-50" />
      <path d="M58 104h44M62 96h36" />
      <path d="M44 150c24 10 48 10 72 0" opacity=".55" />
      <path d="M80 96V30M80 60c-10-8-14-20-12-34M80 46c10-8 14-20 12-34" />
      <path d="M66 96C60 72 48 58 34 52M94 96c6-24 18-38 32-44" />
      <circle cx="34" cy="50" r="4" /><circle cx="126" cy="50" r="4" /><circle cx="80" cy="26" r="4" />
    </svg>
  );
}

/** A crescent moon with stars. */
export function Moon({ class: cls }: P) {
  return (
    <svg class={cls} viewBox="0 0 160 160" aria-hidden="true" {...base}>
      <path d="M104 28a56 56 0 1 0 28 92 46 46 0 0 1-28-92z" />
      <path d="M124 44v12M118 50h12M138 78v8M134 82h8M40 30v8M36 34h8" />
    </svg>
  );
}

/** Soft dunes under a low sun: a wide banner motif. */
export function Dunes({ class: cls }: P) {
  return (
    <svg class={cls} viewBox="0 0 400 160" preserveAspectRatio="xMidYMax slice" aria-hidden="true" {...base}>
      <circle cx="300" cy="70" r="30" />
      {rays(300, 70, 38, 54, 18, 0, 2 * Math.PI * (17 / 18))}
      <path d="M0 120c60-30 110-30 170 0s120 30 230-8" />
      <path d="M0 138c70-24 120-24 190 0s130 24 210-6" />
      <path d="M0 154c80-18 140-18 210 0s130 18 190-4" opacity=".6" />
    </svg>
  );
}

/** A dumbbell, drawn in the same hand. */
export function Weights({ class: cls }: P) {
  return (
    <svg class={cls} viewBox="0 0 200 120" aria-hidden="true" {...base}>
      <path d="M66 60h68" />
      <rect x="48" y="34" width="18" height="52" rx="6" /><rect x="134" y="34" width="18" height="52" rx="6" />
      <rect x="32" y="44" width="16" height="32" rx="5" /><rect x="152" y="44" width="16" height="32" rx="5" />
      <path d="M24 60h8M168 60h8" />
      <path d="M20 104h160" opacity=".5" />
    </svg>
  );
}

/** A bowl with steam: nutrition. */
export function Bowl({ class: cls }: P) {
  return (
    <svg class={cls} viewBox="0 0 200 140" aria-hidden="true" {...base}>
      <path d="M30 70h140c0 34-30 56-70 56s-70-22-70-56z" />
      <path d="M50 82c20 8 80 8 100 0" opacity=".55" />
      <path d="M80 54c-8-10 8-16 0-28M100 54c-8-10 8-16 0-28M120 54c-8-10 8-16 0-28" />
      <path d="M76 126h48" />
    </svg>
  );
}
