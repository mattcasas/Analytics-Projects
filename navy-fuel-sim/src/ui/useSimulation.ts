import { useCallback, useEffect, useRef, useState } from 'react';
import type { Recording } from '../sim/recorder';
import type { Issue } from '../sim/scenario';
import type { WorkerRequest, WorkerResponse } from '../sim/worker';
import type { Scenario } from '../sim/types';

export type RunStatus =
  | { kind: 'idle' }
  | { kind: 'running'; fraction: number }
  | { kind: 'done' }
  | { kind: 'invalid' }
  | { kind: 'error'; message: string };

/** Owns the simulation worker. Only the latest run's results are kept. */
export function useSimulation() {
  const workerRef = useRef<Worker | null>(null);
  const runIdRef = useRef(0);
  const [status, setStatus] = useState<RunStatus>({ kind: 'idle' });
  const [recording, setRecording] = useState<Recording | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);

  useEffect(() => {
    const worker = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      if (msg.runId !== runIdRef.current) return;
      if (msg.type === 'progress') setStatus({ kind: 'running', fraction: msg.fraction });
      if (msg.type === 'done') {
        setRecording(msg.recording);
        setIssues(msg.issues);
        setStatus({ kind: 'done' });
      }
      if (msg.type === 'invalid') {
        setIssues(msg.issues);
        setStatus({ kind: 'invalid' });
      }
      if (msg.type === 'error') setStatus({ kind: 'error', message: msg.message });
    };
    workerRef.current = worker;
    return () => worker.terminate();
  }, []);

  const run = useCallback((scenario: Scenario) => {
    const runId = ++runIdRef.current;
    setStatus({ kind: 'running', fraction: 0 });
    const req: WorkerRequest = { type: 'run', runId, scenario };
    workerRef.current?.postMessage(req);
  }, []);

  return { status, recording, issues, run };
}
