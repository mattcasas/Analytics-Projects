import { useEffect, useMemo, useRef, useState } from 'react';
import indopac from '../data/scenarios/indopac.json';
import mideast from '../data/scenarios/mideast.json';
import multi from '../data/scenarios/multi.json';
import type { RunSummary } from '../sim/metrics';
import type { Overrides } from '../sim/scenario';
import { applyOverrides } from '../sim/scenario';
import type { Scenario } from '../sim/types';
import { fuelSeries, shipsAt, trackOf } from './frames';
import { formatClock, formatElapsed } from './labels';
import { MapView } from './MapView';
import { EventLog, FleetPanel, ShipDetail, SummaryPanel, WhatIfPanel } from './Panels';
import { Timeline } from './Timeline';
import { useSimulation } from './useSimulation';

const BUNDLED = [indopac, mideast, multi] as Scenario[];
const SPEEDS = [
  { hoursPerSec: 2, label: '2 h/s' },
  { hoursPerSec: 12, label: '12 h/s' },
  { hoursPerSec: 48, label: '2 d/s' },
];
type Tab = 'summary' | 'fleet' | 'log' | 'whatif';

export interface Baseline {
  label: string;
  summary: RunSummary;
}

export function App() {
  const [scenarios, setScenarios] = useState<Scenario[]>(BUNDLED);
  const [scenarioId, setScenarioId] = useState(BUNDLED[0].id);
  const [overrides, setOverrides] = useState<Overrides>({});
  const [ranWith, setRanWith] = useState<Overrides>({});
  const [baseline, setBaseline] = useState<Baseline | null>(null);
  const [tab, setTab] = useState<Tab>('summary');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const { status, recording, issues, run } = useSimulation();
  const fileInput = useRef<HTMLInputElement>(null);

  const base = scenarios.find((s) => s.id === scenarioId) ?? scenarios[0];
  const scenario = useMemo(() => applyOverrides(base, ranWith), [base, ranWith]);

  // A new scenario starts fresh: default settings, new baseline.
  useEffect(() => {
    setOverrides({});
    setRanWith({});
    setBaseline(null);
    setSelectedId(null);
    run(base);
  }, [base, run]);

  // Each finished run restarts playback; the first run of a scenario becomes the baseline.
  useEffect(() => {
    if (!recording) return;
    setFrame(0);
    setPlaying(true);
    setBaseline((b) => b ?? { label: 'Scenario defaults', summary: recording.summary });
  }, [recording]);

  useEffect(() => {
    if (!playing || !recording) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dtSec = (now - last) / 1000;
      last = now;
      setFrame((f) => {
        const next = f + (dtSec * SPEEDS[speed].hoursPerSec) / recording.frameHours;
        if (next >= recording.frames - 1) {
          setPlaying(false);
          return recording.frames - 1;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, recording]);

  const ships = useMemo(() => (recording ? shipsAt(recording, frame) : []), [recording, frame]);
  // Panels refresh once per simulated hour rather than every animation frame.
  const hourFrame = Math.floor(frame);
  const panelShips = useMemo(() => (recording ? shipsAt(recording, hourFrame) : []), [recording, hourFrame]);
  const selectedIndex = recording ? recording.ships.findIndex((s) => s.id === selectedId) : -1;
  const track = useMemo(
    () => (recording && selectedIndex >= 0 ? trackOf(recording, selectedIndex, hourFrame) : null),
    [recording, selectedIndex, hourFrame],
  );
  const series = useMemo(
    () => (recording && selectedIndex >= 0 ? fuelSeries(recording, selectedIndex) : null),
    [recording, selectedIndex],
  );
  const hours = recording ? frame * recording.frameHours : 0;
  const running = status.kind === 'running';

  const runWhatIf = () => {
    setRanWith(overrides);
    run(applyOverrides(base, overrides));
  };

  const loadFile = async (file: File) => {
    try {
      const s = JSON.parse(await file.text()) as Scenario;
      if (!s.id || !Array.isArray(s.receivers)) throw new Error('not a scenario');
      const id = scenarios.some((x) => x.id === s.id) ? `${s.id}-${Date.now()}` : s.id;
      setScenarios((list) => [...list, { ...s, id }]);
      setScenarioId(id);
    } catch {
      alert(`${file.name} is not a scenario file. Scenario files are JSON saved from this tool.`);
    }
  };

  const saveFile = () => {
    const blob = new Blob([JSON.stringify(applyOverrides(base, overrides), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${base.id}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const jumpTo = (h: number, shipId?: string) => {
    if (!recording) return;
    setPlaying(false);
    setFrame(h / recording.frameHours);
    if (shipId) setSelectedId(shipId);
  };

  return (
    <div className="app">
      <div className="marking" role="note">UNCLASSIFIED // {base.marking.replace(/^NOTIONAL - UNCLASSIFIED /, 'NOTIONAL ')}</div>

      <header className="bar">
        <div className="brand">
          <h1>CLF Fuel Distribution</h1>
          <select
            aria-label="Scenario"
            value={scenarioId}
            onChange={(e) => setScenarioId(e.target.value)}
            disabled={running}
          >
            {scenarios.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
          <button className="ghost" onClick={() => fileInput.current?.click()}>Open file</button>
          <button className="ghost" onClick={saveFile}>Save file</button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => e.target.files?.[0] && loadFile(e.target.files[0])}
          />
        </div>

        <div className="transport">
          <button
            className="play"
            onClick={() => {
              if (recording && frame >= recording.frames - 1) setFrame(0);
              setPlaying((p) => !p);
            }}
            disabled={!recording || running}
            aria-label={playing ? 'Pause' : 'Play'}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <div className="speeds" role="radiogroup" aria-label="Playback speed">
            {SPEEDS.map((s, i) => (
              <button key={s.label} role="radio" aria-checked={speed === i} className={speed === i ? 'on' : ''} onClick={() => setSpeed(i)}>
                {s.label}
              </button>
            ))}
          </div>
          <div className="clock" aria-live="off">
            <span className="elapsed">{formatElapsed(hours)}</span>
            <span className="dtg">{formatClock(scenario.startTime, hours)}</span>
          </div>
        </div>
      </header>

      <main className="body">
        <section className="stage">
          <MapView scenario={base} ships={ships} track={track} selectedId={selectedId} onSelect={setSelectedId} />
          {running && (
            <div className="overlay" role="status">
              Simulating {Math.round(scenario.durationDays)} days…
              <progress value={status.fraction} max={1} />
            </div>
          )}
          {status.kind === 'invalid' && (
            <div className="overlay problem" role="alert">
              <strong>This scenario can't run yet.</strong>
              <ul>{issues.filter((i) => i.level === 'error').map((i) => <li key={i.message}>{i.message}</li>)}</ul>
            </div>
          )}
          {status.kind === 'error' && (
            <div className="overlay problem" role="alert">
              <strong>The simulation stopped with an error.</strong>
              <p>{status.message}</p>
            </div>
          )}
          {recording && (
            <Timeline
              frames={recording.frames}
              frameHours={recording.frameHours}
              frame={frame}
              events={recording.events}
              onScrub={(f) => {
                setPlaying(false);
                setFrame(f);
              }}
            />
          )}
        </section>

        <aside className="side">
          {recording && selectedIndex >= 0 && series ? (
            <ShipDetail
              ship={panelShips[selectedIndex]}
              summary={recording.summary}
              series={series}
              frame={hourFrame}
              onClose={() => setSelectedId(null)}
            />
          ) : (
            <>
              <nav className="tabs" role="tablist">
                {(
                  [
                    ['summary', 'Summary'],
                    ['fleet', 'Fleet'],
                    ['log', 'Events'],
                    ['whatif', 'What if'],
                  ] as [Tab, string][]
                ).map(([id, label]) => (
                  <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
                    {label}
                  </button>
                ))}
              </nav>
              <div className="panel" role="tabpanel">
                {!recording && <p className="muted">Running the scenario…</p>}
                {recording && tab === 'summary' && (
                  <SummaryPanel
                    scenario={scenario}
                    summary={recording.summary}
                    baseline={baseline}
                    warnings={issues.filter((i) => i.level === 'warning').map((i) => i.message)}
                    onMakeBaseline={() => setBaseline({ label: 'Pinned run', summary: recording.summary })}
                  />
                )}
                {recording && tab === 'fleet' && <FleetPanel ships={panelShips} onSelect={setSelectedId} />}
                {recording && tab === 'log' && <EventLog events={recording.events} now={hours} onJump={jumpTo} />}
                {tab === 'whatif' && (
                  <WhatIfPanel
                    scenario={base}
                    overrides={overrides}
                    dirty={JSON.stringify(overrides) !== JSON.stringify(ranWith)}
                    running={running}
                    onChange={setOverrides}
                    onRun={runWhatIf}
                    onReset={() => setOverrides({})}
                  />
                )}
              </div>
            </>
          )}
        </aside>
      </main>
    </div>
  );
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M4 2.5v11l9-5.5z" fill="currentColor" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" fill="currentColor" />
    </svg>
  );
}
