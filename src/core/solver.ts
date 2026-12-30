import { Matrix } from 'ml-matrix';
import type { StructuralModel, AnalysisResults } from './types';
import { assembleElements } from './assembler';
import { getRestrainedDofs } from './boundary-conditions';
import {
  describeInstability, solveSparse, UnstableStructureError, type ElementStiffness,
} from './linear-solver';
import { postProcess, type StiffnessOperator } from './post-processor';

export type SolverPhase = 'assembly' | 'boundaries' | 'solving' | 'postprocess';

/** K · u as a sum over the elements, so the dense K is never built. */
function stiffnessOperator(elements: readonly ElementStiffness[]): StiffnessOperator {
  return {
    mmul(u) {
      const result = Matrix.zeros(u.rows, 1);
      for (const { dofs, k } of elements) {
        for (let r = 0; r < dofs.length; r++) {
          let sum = 0;
          for (let c = 0; c < dofs.length; c++) sum += k[r * dofs.length + c] * u.get(dofs[c], 0);
          result.set(dofs[r], 0, result.get(dofs[r], 0) + sum);
        }
      }
      return result;
    },
  };
}

/**
 * Run a full static linear analysis on the structural model.
 *
 * Pipeline:
 * 1. Element stiffness matrices in global axes, and the load vector
 * 2. Restrained DOFs from the supports
 * 3. Factor and solve K · u = F for the free DOFs
 * 4. Post-process: reactions and internal forces
 *
 * The worker runs this same function; `onPhase` reports each step to it.
 */
export function solveModel(
  model: StructuralModel,
  onPhase?: (phase: SolverPhase) => void,
): AnalysisResults {
  // Validate model
  if (model.nodes.length === 0) throw new Error('Model has no nodes');
  if (model.elements.length === 0) throw new Error('Model has no elements');
  if (model.supports.length === 0) throw new Error('Model has no supports');

  onPhase?.('assembly');
  const {
    F, nodeIndexMap, elementTransformations, elementLocalStiffness, elementStiffness, totalDof,
  } = assembleElements(model);

  onPhase?.('boundaries');
  const restrainedDofs = getRestrainedDofs(model.supports, nodeIndexMap);
  if (restrainedDofs.size === totalDof) {
    throw new Error('All DOFs are restrained — no solution needed');
  }

  onPhase?.('solving');
  let displacements: number[];
  try {
    displacements = Array.from(solveSparse(totalDof, elementStiffness, F.to1DArray(), restrainedDofs));
  } catch (error) {
    if (error instanceof UnstableStructureError) {
      throw new Error(describeInstability(model, error.dof), { cause: error });
    }
    throw error;
  }

  onPhase?.('postprocess');
  return postProcess(
    model,
    displacements,
    stiffnessOperator(elementStiffness),
    F,
    nodeIndexMap,
    elementTransformations,
    elementLocalStiffness,
    restrainedDofs
  );
}
