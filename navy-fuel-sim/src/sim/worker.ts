// Runs simulations off the main thread so the map stays responsive.

import maskUrl from '../data/landmask.bin?url';
import { LandMask } from './landmask';
import type { Recording } from './recorder';
import { record } from './recorder';
import { GridRouter } from './routing';
import type { Issue } from './scenario';
import { validateScenario } from './scenario';
import type { Scenario } from './types';

export type WorkerRequest = { type: 'run'; runId: number; scenario: Scenario };
export type WorkerResponse =
  | { type: 'progress'; runId: number; fraction: number }
  | { type: 'done'; runId: number; recording: Recording; issues: Issue[] }
  | { type: 'invalid'; runId: number; issues: Issue[] }
  | { type: 'error'; runId: number; message: string };

let routerPromise: Promise<{ mask: LandMask; router: GridRouter }> | null = null;

function getRouter() {
  routerPromise ??= fetch(maskUrl)
    .then((res) => res.arrayBuffer())
    .then((buf) => {
      const mask = LandMask.fromPacked(new Uint8Array(buf));
      return { mask, router: new GridRouter(mask) };
    });
  return routerPromise;
}

const post = (msg: WorkerResponse, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(msg, transfer);

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const { runId, scenario } = e.data;
  try {
    const { mask, router } = await getRouter();
    const issues = validateScenario(scenario, mask);
    if (issues.some((i) => i.level === 'error')) {
      post({ type: 'invalid', runId, issues });
      return;
    }
    const recording = record(scenario, router, (fraction) => post({ type: 'progress', runId, fraction }));
    const r = recording;
    post({ type: 'done', runId, recording, issues }, [
      r.lat.buffer,
      r.lon.buffer,
      r.fuel.buffer,
      r.state.buffer,
      r.targetLat.buffer,
      r.targetLon.buffer,
    ]);
  } catch (err) {
    post({ type: 'error', runId, message: err instanceof Error ? err.message : String(err) });
  }
};
