import React from 'react';
import { ShowEnd } from './updatePlayback';

const C = 120, R = 104, GAP = 5;
const BEAT = 'M62 124 h24 l7 -9 l7 9 h7 l9 -40 l12 66 l9 -26 h8 l6 -8 l6 8 h18';

function arc(from: number, to: number): string {
  const at = (deg: number) => { const a = (deg * Math.PI) / 180; return `${(C + R * Math.sin(a)).toFixed(2)} ${(C - R * Math.cos(a)).toFixed(2)}`; };
  return `M ${at(from)} A ${R} ${R} 0 ${to - from > 180 ? 1 : 0} 1 ${at(to)}`;
}

/** One picture per stage, drawn inside the ring. Shapes only: the words are beside it. */
function Glyph({ name }: { name: string }) {
  switch (name) {
    case 'download': return (
      <g className="ushow-g-download">
        <rect className="ushow-packet" x="96" y="60" width="11" height="11" rx="2.5" />
        <rect className="ushow-packet" x="114.5" y="60" width="11" height="11" rx="2.5" />
        <rect className="ushow-packet" x="133" y="60" width="11" height="11" rx="2.5" />
        <path className="ushow-line" d="M80 126 v28 a8 8 0 0 0 8 8 h64 a8 8 0 0 0 8 -8 v-28" />
        <path className="ushow-line ushow-fill-level" d="M92 150 h56" />
      </g>
    );
    case 'verify': return (
      <g className="ushow-g-verify">
        <rect className="ushow-line" x="84" y="66" width="62" height="86" rx="7" />
        <path className="ushow-line ushow-faint" d="M96 86 h38 M96 100 h26" />
        <path className="ushow-line ushow-accent ushow-signature" pathLength="1" d="M95 132 c5 -14 9 -14 11 -2 s6 8 9 -2 s6 -6 8 2 s5 2 12 -4" />
        <g className="ushow-stamp">
          <circle className="ushow-line ushow-accent ushow-stamp-disc" cx="150" cy="150" r="19" />
          <path className="ushow-line ushow-accent" d="M141 150 l6.5 6.5 l12 -13" />
        </g>
      </g>
    );
    case 'backup': return (
      <g className="ushow-g-backup">
        <path className="ushow-line ushow-faint" d="M70 88 v-16 h16 M154 72 h16 v16 M170 152 v16 h-16 M86 168 h-16 v-16" />
        <g className="ushow-copy">
          <path className="ushow-line ushow-accent" d="M94 100 v40 c0 7 12 11 26 11 s26 -4 26 -11 v-40" />
          <ellipse className="ushow-line ushow-accent" cx="120" cy="100" rx="26" ry="10" />
        </g>
        <g>
          <path className="ushow-line ushow-solid" d="M94 100 v40 c0 7 12 11 26 11 s26 -4 26 -11 v-40" />
          <path className="ushow-line" d="M94 120 c0 7 12 11 26 11 s26 -4 26 -11" />
          <ellipse className="ushow-line ushow-solid" cx="120" cy="100" rx="26" ry="10" />
        </g>
        <circle className="ushow-flash" cx="120" cy="120" r="62" />
      </g>
    );
    case 'switch': return (
      <g className="ushow-g-switch">
        <g className="ushow-swap">
          <rect className="ushow-line ushow-faint" x="86" y="78" width="68" height="26" rx="13" />
          <rect className="ushow-block" x="86" y="136" width="68" height="26" rx="13" />
        </g>
        <path className="ushow-line ushow-faint" d="M166 104 a34 34 0 0 1 0 32 M74 136 a34 34 0 0 1 0 -32" />
      </g>
    );
    case 'restart': return (
      <g className="ushow-g-restart">
        <circle className="ushow-echo" cx="120" cy="120" r="34" />
        <circle className="ushow-echo ushow-echo-late" cx="120" cy="120" r="34" />
        <g className="ushow-power">
          <path className="ushow-line" d="M104 98 a28 28 0 1 0 32 0" />
          <path className="ushow-line" d="M120 86 v30" />
        </g>
      </g>
    );
    case 'health': return (
      <g className="ushow-g-health">
        <path className="ushow-line ushow-faint" d={BEAT} />
        <path className="ushow-line ushow-accent ushow-beat" pathLength="1" d={BEAT} />
      </g>
    );
    case 'done': return <path className="ushow-line ushow-check" pathLength="1" d="M86 122 l24 24 l46 -50" />;
    case 'rolled_back': return <path className="ushow-line ushow-end-mark" d="M100 96 l-18 18 l18 18 M82 114 h52 a22 22 0 0 1 0 44 h-30" />;
    case 'failed': return <path className="ushow-line ushow-end-mark" d="M120 78 v52 M120 154 v2" />;
    default: return (
      <g className="ushow-g-wait">
        <circle className="ushow-dot" cx="98" cy="120" r="5" /><circle className="ushow-dot" cx="120" cy="120" r="5" /><circle className="ushow-dot" cx="142" cy="120" r="5" />
      </g>
    );
  }
}

interface Props {
  order: string[];
  /** The stage on screen: -1 while preparing. */
  shown: number;
  end: ShowEnd | null;
  /** No motion: the same picture, standing still. */
  still: boolean;
  /** A new version went in: the seal closes with a short burst. A rollback only closes. */
  festive: boolean;
}

/** The ring: one arc per stage, closing into a seal when the run is done, with the stage's picture inside. */
export default function UpdateShowScene({ order, shown, end, still, festive }: Props) {
  const span = 360 / order.length;
  const name = end ?? order[shown] ?? 'requested';
  return (
    <svg className={`ushow-scene ${still ? 'is-still' : 'is-animated'} ${end ? `is-${end}` : 'is-running'}`} viewBox="0 0 240 240" aria-hidden="true" focusable="false">
      {end === 'done' && festive && !still && (
        <g className="ushow-burst">
          {Array.from({ length: 18 }, (_, i) => (
            <g key={i} transform={`rotate(${i * 20} ${C} ${C})`}><path className="ushow-ray" style={{ animationDelay: `${(i % 3) * 60}ms` }} d="M120 8 v-7" /></g>
          ))}
        </g>
      )}
      {order.map((stage, i) => {
        const state = end === 'done' || i < shown ? 'done' : i === shown ? (end ? 'bad' : 'now') : 'todo';
        return <path key={stage} className={`ushow-seg is-${state}`} d={arc(i * span + GAP / 2, (i + 1) * span - GAP / 2)} />;
      })}
      {end === 'done' && <circle className="ushow-seal" cx={C} cy={C} r={R} pathLength="1" transform={`rotate(-90 ${C} ${C})`} />}
      <g key={name} className="ushow-glyph"><Glyph name={name} /></g>
    </svg>
  );
}
