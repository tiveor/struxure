import type { StructuralModel } from './types';
import { DOF_PER_NODE } from './types';

/** An element's 12x12 stiffness in global axes (row-major) and its DOF numbers. */
export interface ElementStiffness {
  dofs: number[];
  k: Float64Array;
}

/**
 * A pivot this much smaller than the diagonal it started from means the DOF
 * has no stiffness left once the others are eliminated: a mechanism. Round-off
 * leaves about 1e-14 there, and a long but stable chain of members stays
 * several orders of magnitude above this.
 */
const PIVOT_TOLERANCE = 1e-11;

/** The structure, or part of it, can move without resistance at one DOF. */
export class UnstableStructureError extends Error {
  readonly dof: number;
  constructor(dof: number) {
    super(`The stiffness matrix is singular at DOF ${dof}`);
    this.name = 'UnstableStructureError';
    this.dof = dof;
  }
}

const DOF_NAMES = [
  'move along X', 'move along Y', 'move along Z',
  'rotate about X', 'rotate about Y', 'rotate about Z',
];

/** User-facing message naming the node and direction that are free to move. */
export function describeInstability(model: StructuralModel, dof: number): string {
  const node = model.nodes[Math.floor(dof / DOF_PER_NODE)];
  if (!model.elements.some((e) => e.nodeI === node.id || e.nodeJ === node.id)) {
    return `Node ${node.id} is not connected to any element. Connect it, delete it or fix it.`;
  }
  return `The structure is unstable: node ${node.id} can ${DOF_NAMES[dof % DOF_PER_NODE]} ` +
    'without resistance. Add a support or a member that prevents it.';
}

/**
 * Reverse Cuthill-McKee ordering of the nodes. Numbering connected nodes close
 * together keeps the stiffness matrix narrow around its diagonal, which is what
 * makes the skyline factorization fast. Returns node indices in the new order.
 */
export function reverseCuthillMcKee(nodeCount: number, edges: readonly (readonly [number, number])[]): number[] {
  const neighbours: Set<number>[] = Array.from({ length: nodeCount }, () => new Set());
  for (const [a, b] of edges) {
    if (a === b) continue;
    neighbours[a].add(b);
    neighbours[b].add(a);
  }
  const degree = neighbours.map((n) => n.size);
  const byDegree = (a: number, b: number) => degree[a] - degree[b] || a - b;

  /** Breadth-first levels from a start node; the last one is the farthest away. */
  const levelsFrom = (start: number): number[][] => {
    const seen = new Set([start]);
    const levels = [[start]];
    for (;;) {
      const next: number[] = [];
      for (const node of levels[levels.length - 1]) {
        for (const other of neighbours[node]) {
          if (!seen.has(other)) {
            seen.add(other);
            next.push(other);
          }
        }
      }
      if (next.length === 0) return levels;
      levels.push(next);
    }
  };

  const order: number[] = [];
  const placed = new Array<boolean>(nodeCount).fill(false);
  for (const seed of Array.from({ length: nodeCount }, (_, i) => i).sort(byDegree)) {
    if (placed[seed]) continue;

    // Start from an end of the structure (a pseudo-peripheral node).
    let start = seed;
    let levels = levelsFrom(start);
    for (;;) {
      const candidate = [...levels[levels.length - 1]].sort(byDegree)[0];
      const further = levelsFrom(candidate);
      if (further.length <= levels.length) break;
      start = candidate;
      levels = further;
    }

    placed[start] = true;
    const first = order.length;
    order.push(start);
    for (let i = first; i < order.length; i++) {
      for (const other of [...neighbours[order[i]]].sort(byDegree)) {
        if (!placed[other]) {
          placed[other] = true;
          order.push(other);
        }
      }
    }
  }
  return order.reverse();
}

/**
 * Solve K u = F for the free DOFs, with u = 0 at the restrained ones.
 *
 * K is symmetric, so only its upper triangle is stored, each column from its
 * first non-zero down to the diagonal (a skyline), and factored in place as
 * L D Lt (Bathe, Finite Element Procedures, Sec. 8.2). Nothing outside the
 * skyline is ever filled in, so memory and time follow the bandwidth of the
 * structure rather than the square and cube of its size.
 *
 * @throws UnstableStructureError when the structure is a mechanism
 */
export function solveSparse(
  totalDof: number,
  elements: readonly ElementStiffness[],
  F: ArrayLike<number>,
  restrained: ReadonlySet<number>,
): Float64Array {
  // Equation number of every free DOF, following the node order.
  const nodeOf = (dof: number) => Math.floor(dof / DOF_PER_NODE);
  const nodeOrder = reverseCuthillMcKee(
    totalDof / DOF_PER_NODE,
    elements.map((e) => [nodeOf(e.dofs[0]), nodeOf(e.dofs[DOF_PER_NODE])] as const),
  );
  const equation = new Int32Array(totalDof).fill(-1);
  const dofOf: number[] = [];
  for (const node of nodeOrder) {
    for (let d = 0; d < DOF_PER_NODE; d++) {
      const dof = node * DOF_PER_NODE + d;
      if (restrained.has(dof)) continue;
      equation[dof] = dofOf.length;
      dofOf.push(dof);
    }
  }
  const n = dofOf.length;

  // First non-zero row of each column, then where each column starts.
  const top = Int32Array.from({ length: n }, (_, i) => i);
  for (const { dofs } of elements) {
    const eqs = dofs.map((dof) => equation[dof]).filter((eq) => eq >= 0);
    const lowest = Math.min(...eqs);
    for (const eq of eqs) top[eq] = Math.min(top[eq], lowest);
  }
  // Entry (i, j) of the upper triangle is at offset[j] + i.
  const offset = new Float64Array(n);
  let size = 0;
  for (let j = 0; j < n; j++) {
    offset[j] = size - top[j];
    size += j - top[j] + 1;
  }

  const a = new Float64Array(size);
  for (const { dofs, k } of elements) {
    for (let c = 0; c < dofs.length; c++) {
      const j = equation[dofs[c]];
      if (j < 0) continue;
      for (let r = 0; r < dofs.length; r++) {
        const i = equation[dofs[r]];
        if (i >= 0 && i <= j) a[offset[j] + i] += k[r * dofs.length + c];
      }
    }
  }

  // Factor in place: the strict upper triangle becomes Lt, the diagonal D.
  for (let j = 0; j < n; j++) {
    const oj = offset[j];
    const tj = top[j];
    const original = a[oj + j];
    for (let i = tj + 1; i < j; i++) {
      const oi = offset[i];
      let sum = 0;
      for (let k = Math.max(top[i], tj); k < i; k++) sum += a[oi + k] * a[oj + k];
      a[oj + i] -= sum;
    }
    let pivot = original;
    for (let i = tj; i < j; i++) {
      const g = a[oj + i];
      const l = g / a[offset[i] + i];
      pivot -= l * g;
      a[oj + i] = l;
    }
    if (!(pivot > PIVOT_TOLERANCE * original)) throw new UnstableStructureError(dofOf[j]);
    a[oj + j] = pivot;
  }

  // Forward substitution, division by D, back substitution.
  const x = Float64Array.from(dofOf, (dof) => F[dof]);
  for (let j = 0; j < n; j++) {
    let sum = 0;
    for (let i = top[j]; i < j; i++) sum += a[offset[j] + i] * x[i];
    x[j] -= sum;
  }
  for (let j = 0; j < n; j++) x[j] /= a[offset[j] + j];
  for (let j = n - 1; j >= 0; j--) {
    for (let i = top[j]; i < j; i++) x[i] -= a[offset[j] + i] * x[j];
  }

  const u = new Float64Array(totalDof);
  for (let eq = 0; eq < n; eq++) u[dofOf[eq]] = x[eq];
  return u;
}
