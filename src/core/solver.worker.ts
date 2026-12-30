/**
 * Web Worker for structural analysis solver.
 * Runs the full solve pipeline off the main thread.
 */
import type { StructuralModel, AnalysisResults } from './types';
import { solveModel, type SolverPhase } from './solver';

const PHASE_PROGRESS: Record<SolverPhase, number> = {
  assembly: 0.2, boundaries: 0.4, solving: 0.6, postprocess: 0.8,
};

export type WorkerMessage =
  | { type: 'solve'; model: StructuralModel }
  | { type: 'cancel' };

/** `AnalysisResults` with its Maps flattened to plain objects for structured cloning. */
export type SerializedAnalysisResults =
  Omit<AnalysisResults, 'reactions' | 'elementForces' | 'nodeDisplacements'> & {
    reactions: Record<string, number[]>;
    elementForces: Record<string, { startForces: number[]; endForces: number[] }>;
    nodeDisplacements: Record<string, number[]>;
  };

export type WorkerResponse =
  | { type: 'progress'; step: string; progress: number }
  | { type: 'result'; results: SerializedAnalysisResults }
  | { type: 'error'; message: string };

self.onmessage = (event: MessageEvent<WorkerMessage>) => {
  const msg = event.data;

  if (msg.type === 'solve') {
    try {
      solvePipeline(msg.model);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown solver error';
      self.postMessage({ type: 'error', message } satisfies WorkerResponse);
    }
  }
};

function solvePipeline(model: StructuralModel) {
  const results = solveModel(model, (step) => {
    self.postMessage({ type: 'progress', step, progress: PHASE_PROGRESS[step] } satisfies WorkerResponse);
  });

  // Serialize Map objects for structured cloning
  const serializedResults = {
    ...results,
    reactions: Object.fromEntries(results.reactions),
    elementForces: Object.fromEntries(results.elementForces),
    nodeDisplacements: Object.fromEntries(results.nodeDisplacements),
  };

  self.postMessage({ type: 'progress', step: 'complete', progress: 1.0 } satisfies WorkerResponse);
  self.postMessage({ type: 'result', results: serializedResults } satisfies WorkerResponse);
}
