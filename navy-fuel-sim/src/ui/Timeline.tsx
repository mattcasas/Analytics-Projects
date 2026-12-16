import type { SimEvent } from '../sim/types';
import { formatElapsed } from './labels';

interface Props {
  frames: number;
  frameHours: number;
  frame: number;
  events: SimEvent[];
  onScrub: (frame: number) => void;
}

/** Scrubber along the bottom of the map. Warnings and failures are marked so they are easy to find. */
export function Timeline({ frames, frameHours, frame, events, onScrub }: Props) {
  const totalHours = (frames - 1) * frameHours;
  const marks = events.filter((e) => e.severity !== 'info');
  const days = Math.floor(totalHours / 24);
  const dayStep = days > 40 ? 10 : days > 14 ? 5 : 1;
  return (
    <div className="timeline">
      <div className="ticks" aria-hidden="true">
        {Array.from({ length: Math.floor(days / dayStep) + 1 }, (_, k) => k * dayStep).map((d) => (
          <span key={d} style={{ left: `${((d * 24) / totalHours) * 100}%` }}>D+{d}</span>
        ))}
        {marks.map((e, i) => (
          <i key={i} className={e.severity} style={{ left: `${(e.t / totalHours) * 100}%` }} title={e.text} />
        ))}
      </div>
      <input
        type="range"
        min={0}
        max={frames - 1}
        step={0.25}
        value={frame}
        onChange={(e) => onScrub(Number(e.target.value))}
        aria-label="Simulation time"
        aria-valuetext={formatElapsed(frame * frameHours)}
      />
    </div>
  );
}
