import { useState } from 'react';
import type { RunSummary } from '../sim/metrics';
import type { Overrides } from '../sim/scenario';
import { findClfClass, findReceiverClass } from '../sim/shipClasses';
import type { Policy, Scenario, SimEvent } from '../sim/types';
import type { Baseline } from './App';
import type { ShipFrame } from './frames';
import { formatElapsed, fuelLevel, stateLabel } from './labels';

// ---------------------------------------------------------------- summary

interface SummaryProps {
  scenario: Scenario;
  summary: RunSummary;
  baseline: Baseline | null;
  warnings: string[];
  onMakeBaseline: () => void;
}

export function SummaryPanel({ scenario, summary, baseline, warnings, onMakeBaseline }: SummaryProps) {
  const s = summary;
  const [lead, ...rest] = s.headlines;
  const comparing = baseline && baseline.summary !== summary;
  return (
    <div className="summary">
      <p className="lede">{lead}</p>
      <ul className="headlines">
        {rest.map((h) => <li key={h}>{h}</li>)}
      </ul>

      <dl className="stats">
        <Stat label="Fleet time on station" value={`${s.fleetOnStationPct}%`} />
        <Stat label="Hours away per ship, per week" value={s.avgOffStationHrsPerShipWeek.toFixed(1)} />
        <Stat label="Average wait for a CLF ship" value={`${s.avgQueueWaitHrs.toFixed(1)} h`} />
        <Stat label="Diversions to port" value={String(s.depotDiversions)} />
        <Stat label="Ships out of fuel" value={String(s.strandedShips)} alert={s.strandedShips > 0} />
        <Stat label="Lowest fuel reached" value={`${s.lowestFuelPct}%`} alert={s.lowestFuelPct < 30} />
      </dl>

      <h2>CLF ships</h2>
      <p className="hint">Share of time on station spent refueling customers. Above 85% means ships start waiting.</p>
      <ul className="bars">
        {s.clfs.map((c) => (
          <li key={c.id}>
            <span className="bar-label">{c.name}</span>
            <span className="bar-track" aria-hidden="true">
              <span className={`bar-fill ${c.utilizationPct >= 85 ? 'critical' : c.utilizationPct >= 60 ? 'caution' : ''}`} style={{ width: `${Math.min(100, c.utilizationPct)}%` }} />
            </span>
            <span className="bar-value">{c.utilizationPct}%</span>
          </li>
        ))}
      </ul>

      {comparing && (
        <>
          <h2>Compared with {baseline.label.toLowerCase()}</h2>
          <table className="compare">
            <thead>
              <tr><th>Measure</th><th>Before</th><th>Now</th></tr>
            </thead>
            <tbody>
              <CompareRow label="Time on station" a={baseline.summary.fleetOnStationPct} b={s.fleetOnStationPct} unit="%" higherIsBetter />
              <CompareRow label="Hours away / ship / week" a={baseline.summary.avgOffStationHrsPerShipWeek} b={s.avgOffStationHrsPerShipWeek} />
              <CompareRow label="Average wait (h)" a={baseline.summary.avgQueueWaitHrs} b={s.avgQueueWaitHrs} />
              <CompareRow label="Diversions to port" a={baseline.summary.depotDiversions} b={s.depotDiversions} />
              <CompareRow label="Ships out of fuel" a={baseline.summary.strandedShips} b={s.strandedShips} />
              <CompareRow label="Lowest fuel" a={baseline.summary.lowestFuelPct} b={s.lowestFuelPct} unit="%" higherIsBetter />
            </tbody>
          </table>
          <button className="ghost wide" onClick={onMakeBaseline}>Compare future runs against this one</button>
        </>
      )}

      {warnings.length > 0 && (
        <>
          <h2>Check the scenario</h2>
          <ul className="warnings">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </>
      )}
      <p className="hint">{scenario.description}</p>
    </div>
  );
}

function Stat({ label, value, alert }: { label: string; value: string; alert?: boolean }) {
  return (
    <div className={alert ? 'stat alert' : 'stat'}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function CompareRow({ label, a, b, unit = '', higherIsBetter }: { label: string; a: number; b: number; unit?: string; higherIsBetter?: boolean }) {
  const d = b - a;
  const better = Math.abs(d) < 0.05 ? 'same' : (d > 0) === !!higherIsBetter ? 'better' : 'worse';
  const fmt = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1)) + unit;
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>{fmt(a)}</td>
      <td className={better}>{fmt(b)}</td>
    </tr>
  );
}

// ---------------------------------------------------------------- fleet

export function FleetPanel({ ships, onSelect }: { ships: ShipFrame[]; onSelect: (id: string) => void }) {
  const clf = ships.filter((s) => s.meta.kind === 'clf');
  const navy = ships.filter((s) => s.meta.kind === 'receiver').sort((a, b) => a.fuel - b.fuel);
  const row = (s: ShipFrame) => (
    <li key={s.meta.id}>
      <button className="ship-row" onClick={() => onSelect(s.meta.id)}>
        <span className="ship-name">{s.meta.name}</span>
        <span className="ship-state">{stateLabel(s.meta, s.state)}</span>
        <span className="gauge" aria-label={`${Math.round(s.fuel * 100)}% ${s.meta.kind === 'clf' ? 'cargo' : 'fuel'}`}>
          <span className={`gauge-fill ${s.meta.kind === 'clf' ? 'clf' : fuelLevel(s.fuel)}`} style={{ width: `${s.fuel * 100}%` }} />
        </span>
        <span className="ship-pct">{Math.round(s.fuel * 100)}%</span>
      </button>
    </li>
  );
  return (
    <div>
      <h2>CLF ships <span className="count">cargo remaining</span></h2>
      <ul className="ships">{clf.map(row)}</ul>
      <h2>Navy ships <span className="count">lowest fuel first</span></h2>
      <ul className="ships">{navy.map(row)}</ul>
    </div>
  );
}

// ---------------------------------------------------------------- events

export function EventLog({ events, now, onJump }: { events: SimEvent[]; now: number; onJump: (t: number, shipId?: string) => void }) {
  const [problemsOnly, setProblemsOnly] = useState(false);
  const shown = events
    .filter((e) => e.t <= now && (!problemsOnly || e.severity !== 'info'))
    .slice(-300)
    .reverse();
  return (
    <div>
      <label className="check">
        <input type="checkbox" checked={problemsOnly} onChange={(e) => setProblemsOnly(e.target.checked)} />
        Only warnings and failures
      </label>
      {shown.length === 0 && <p className="muted">Nothing has happened yet. Press play or drag the timeline.</p>}
      <ol className="events">
        {shown.map((e, i) => (
          <li key={`${e.t}-${i}`} className={e.severity}>
            <button onClick={() => onJump(e.t, e.shipId)}>
              <time>{formatElapsed(e.t)}</time>
              <span>{e.text}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ---------------------------------------------------------------- what if

type Knob = {
  key: keyof Policy | 'durationDays';
  label: string;
  help: string;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
};

const pctFmt = (v: number) => `${Math.round(v * 100)}%`;
const KNOBS: Knob[] = [
  { key: 'refuelThreshold', label: 'Refuel threshold', help: 'Navy ships leave station to refuel when a tank drops below this level.', min: 0.3, max: 0.9, step: 0.05, format: pctFmt },
  { key: 'reserveFraction', label: 'Arrival reserve', help: 'A fuel source only counts as reachable if the ship gets there with at least this much left.', min: 0.05, max: 0.4, step: 0.05, format: pctFmt },
  { key: 'clfReloadThreshold', label: 'CLF reload point', help: 'A CLF ship leaves for port when any cargo drops below this level.', min: 0.1, max: 0.5, step: 0.05, format: pctFmt },
  { key: 'opTempoMultiplier', label: 'Operating tempo', help: 'Scales how fast every Navy ship burns fuel. 1.5× is a surge.', min: 0.5, max: 2, step: 0.1, format: (v) => `${v.toFixed(1)}×` },
  { key: 'pumpRateMultiplier', label: 'Pumping rate', help: 'Scales how fast CLF ships transfer fuel during refueling at sea.', min: 0.5, max: 2, step: 0.1, format: (v) => `${v.toFixed(1)}×` },
  { key: 'receiverTransitKts', label: 'Navy transit speed', help: 'Speed Navy ships make going to and from fuel. Faster burns more fuel.', min: 10, max: 28, step: 1, format: (v) => `${v} kt` },
  { key: 'clfTransitKts', label: 'CLF transit speed', help: 'Speed CLF ships make to and from port.', min: 10, max: 20, step: 1, format: (v) => `${v} kt` },
  { key: 'durationDays', label: 'Length of run', help: 'How many days to simulate.', min: 7, max: 90, step: 1, format: (v) => `${v} days` },
];

interface WhatIfProps {
  scenario: Scenario;
  overrides: Overrides;
  dirty: boolean;
  running: boolean;
  onChange: (o: Overrides) => void;
  onRun: () => void;
  onReset: () => void;
}

export function WhatIfPanel({ scenario, overrides, dirty, running, onChange, onRun, onReset }: WhatIfProps) {
  const value = (k: Knob['key']): number =>
    k === 'durationDays' ? overrides.durationDays ?? scenario.durationDays : overrides.policy?.[k] ?? scenario.policy[k];
  const original = (k: Knob['key']): number => (k === 'durationDays' ? scenario.durationDays : scenario.policy[k]);
  const set = (k: Knob['key'], v: number) => {
    if (k === 'durationDays') onChange({ ...overrides, durationDays: v });
    else onChange({ ...overrides, policy: { ...overrides.policy, [k]: v } });
  };
  const seed = overrides.seed ?? scenario.seed;
  return (
    <div className="whatif">
      <p className="hint">Change a setting, then run the scenario again. The summary compares the new run with the scenario's defaults.</p>
      {KNOBS.map((k) => {
        const v = value(k.key);
        return (
          <div className={v !== original(k.key) ? 'knob changed' : 'knob'} key={k.key}>
            <label htmlFor={`k-${k.key}`}>
              <span>{k.label}</span>
              <output>{k.format(v)}</output>
            </label>
            <input id={`k-${k.key}`} type="range" min={k.min} max={k.max} step={k.step} value={v} onChange={(e) => set(k.key, Number(e.target.value))} />
            <p className="hint">{k.help}</p>
          </div>
        );
      })}
      <div className="knob">
        <label htmlFor="k-seed">
          <span>Random seed</span>
        </label>
        <input id="k-seed" type="number" value={seed} onChange={(e) => onChange({ ...overrides, seed: Number(e.target.value) })} />
        <p className="hint">Changes the ships' starting fuel levels. Try a few seeds to see how much results vary.</p>
      </div>
      <div className="actions">
        <button className="primary" onClick={onRun} disabled={running}>{dirty ? 'Run with these settings' : 'Run again'}</button>
        <button className="ghost" onClick={onReset} disabled={running}>Reset to defaults</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- ship detail

interface DetailProps {
  ship: ShipFrame;
  summary: RunSummary;
  series: number[];
  frame: number;
  onClose: () => void;
}

export function ShipDetail({ ship, summary, series, frame, onClose }: DetailProps) {
  const isClf = ship.meta.kind === 'clf';
  const cls = isClf ? findClfClass(ship.meta.classId) : findReceiverClass(ship.meta.classId);
  const navy = summary.ships.find((s) => s.id === ship.meta.id);
  const clf = summary.clfs.find((s) => s.id === ship.meta.id);
  return (
    <div className="detail">
      <button className="ghost back" onClick={onClose}>Back to overview</button>
      <h2 className="detail-name">{ship.meta.name}</h2>
      <p className="muted">{cls?.name}</p>
      <p className="detail-state">
        {stateLabel(ship.meta, ship.state)}, {Math.round(ship.fuel * 100)}% {isClf ? 'cargo' : 'fuel'}
      </p>
      <Sparkline series={series} frame={frame} clf={isClf} />
      <dl className="stats">
        {navy && (
          <>
            <Stat label="Time on station" value={`${navy.onStationPct}%`} />
            <Stat label="Refuelings at sea" value={String(navy.clfRefuels)} />
            <Stat label="Diversions to port" value={String(navy.depotVisits)} />
            <Stat label="Average wait" value={`${navy.avgQueueWaitHrs.toFixed(1)} h`} />
            <Stat label="Lowest fuel" value={`${navy.minFuelPct}%`} alert={navy.minFuelPct < 30} />
            <Stat label="Ran out of fuel" value={navy.stranded ? 'Yes' : 'No'} alert={navy.stranded} />
          </>
        )}
        {clf && (
          <>
            <Stat label="Busy while on station" value={`${clf.utilizationPct}%`} />
            <Stat label="Time on station" value={`${clf.onStationPct}%`} />
            <Stat label="Ships refueled" value={String(clf.customers)} />
            <Stat label="Trips to port" value={String(clf.depotTrips)} />
            <Stat label="Ship fuel delivered" value={`${Math.round(clf.deliveredBbl.F76 / 1000)}k bbl`} />
            <Stat label="Aviation fuel delivered" value={`${Math.round(clf.deliveredBbl.JP5 / 1000)}k bbl`} />
          </>
        )}
      </dl>
    </div>
  );
}

function Sparkline({ series, frame, clf }: { series: number[]; frame: number; clf: boolean }) {
  const w = 300;
  const h = 90;
  const x = (i: number) => (i / Math.max(1, series.length - 1)) * w;
  const y = (v: number) => h - v * h;
  const d = series.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <figure className="spark">
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`${clf ? 'Cargo' : 'Fuel'} level over the whole run`}>
        <line x1="0" x2={w} y1={y(0.6)} y2={y(0.6)} className="spark-ref" />
        <line x1="0" x2={w} y1={y(0.3)} y2={y(0.3)} className="spark-ref" />
        <path d={d} className={clf ? 'spark-line clf' : 'spark-line'} vectorEffect="non-scaling-stroke" />
        <line x1={x(frame)} x2={x(frame)} y1="0" y2={h} className="spark-now" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption>{clf ? 'Cargo' : 'Fuel'} over the whole run. Guide lines at 60% and 30%.</figcaption>
    </figure>
  );
}
