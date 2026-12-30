import { describe, it, expect } from 'vitest';
import { inverse } from 'ml-matrix';
import { assembleGlobalSystem } from '../assembler';
import { applyBoundaryConditions } from '../boundary-conditions';
import { reverseCuthillMcKee, solveSparse } from '../linear-solver';
import { solveModel } from '../solver';
import type { StructuralModel, Support } from '../types';

const fixed = (nodeId: string, free: Partial<Support> = {}): Support => ({
  nodeId, dx: true, dy: true, dz: true, rx: true, ry: true, rz: true, ...free,
});

/** Rigid-jointed 3D frame, fixed at the base, loaded in all three directions. */
function spaceFrame(nx: number, ny: number, nz: number): StructuralModel {
  const id = (i: number, j: number, k: number) => `${i}-${j}-${k}`;
  const model: StructuralModel = {
    nodes: [], elements: [], supports: [], nodalLoads: [], distributedLoads: [],
    materials: [{ id: 'm', name: 'S', type: 'steel', E: 29000, G: 11200, density: 0, fy: 50 }],
    sections: [{ id: 's', name: 'W10x49', A: 14.4, Ix: 272, Iy: 93.4, J: 1.39 }],
  };
  const connect = (a: string, b: string) => model.elements.push({
    id: `${a}_${b}`, nodeI: a, nodeJ: b, materialId: 'm', sectionId: 's', betaAngle: 0,
  });
  for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
    const node = id(i, j, k);
    model.nodes.push({ id: node, x: i * 240, y: j * 144, z: k * 200 });
    if (j === 0) {
      model.supports.push(fixed(node));
      continue;
    }
    model.nodalLoads.push({ id: `P${node}`, nodeId: node, fx: 1, fy: -10, fz: 0.5, mx: 0, my: 5, mz: 0 });
    connect(id(i, j - 1, k), node);
    if (i > 0) connect(id(i - 1, j, k), node);
    if (k > 0) connect(id(i, j, k - 1), node);
  }
  return model;
}

function cantileverChain(count: number, length: number): StructuralModel {
  const frame = spaceFrame(1, 1, 1);
  return {
    ...frame,
    nodes: Array.from({ length: count + 1 }, (_, i) => ({ id: `N${i}`, x: (i * length) / count, y: 0, z: 0 })),
    elements: Array.from({ length: count }, (_, i) => ({
      id: `E${i}`, nodeI: `N${i}`, nodeJ: `N${i + 1}`, materialId: 'm', sectionId: 's', betaAngle: 0,
    })),
    supports: [fixed('N0')],
    nodalLoads: [{ id: 'P', nodeId: `N${count}`, fx: 0, fy: -1, fz: 0, mx: 0, my: 0, mz: 0 }],
  };
}

describe('solveSparse', () => {
  it('matches the dense inverse on a 3D frame', () => {
    const model = spaceFrame(3, 3, 2);
    const { K, F, nodeIndexMap, totalDof, elementStiffness } = assembleGlobalSystem(model);
    const { K_ff, F_f, freeDofs, restrainedDofs } =
      applyBoundaryConditions(K, F, model.supports, nodeIndexMap, totalDof);
    const dense = inverse(K_ff).mmul(F_f);
    const u = solveSparse(totalDof, elementStiffness, F.to1DArray(), restrainedDofs);

    const scale = Math.max(...dense.to1DArray().map(Math.abs));
    freeDofs.forEach((dof, i) => {
      expect(Math.abs(u[dof] - dense.get(i, 0)) / scale).toBeLessThan(1e-10);
    });
    restrainedDofs.forEach((dof) => expect(u[dof]).toBe(0));
  });

  it('keeps PL^3/3EI on a cantilever split into 200 elements', () => {
    // Badly conditioned on purpose. The instability check must not trip, and
    // the tip deflection must stay exact: 1 * 2000^3 / (3 * 29000 * 272).
    const results = solveModel(cantileverChain(200, 2000));
    const exact = 2000 ** 3 / (3 * 29000 * 272);
    expect(-results.nodeDisplacements.get('N200')![1] / exact).toBeCloseTo(1, 5);
  });

  it('is in equilibrium: reactions balance the loads of a 960-node frame', () => {
    const model = spaceFrame(8, 14, 8);
    expect(model.nodes).toHaveLength(960);
    const { reactions } = solveModel(model);
    const sum = [0, 0, 0];
    reactions.forEach((r) => sum.forEach((_, d) => { sum[d] += r[d]; }));
    const loaded = model.nodalLoads.length;
    expect(sum[0] / -loaded).toBeCloseTo(1, 7);
    expect(sum[1] / (10 * loaded)).toBeCloseTo(1, 7);
    expect(sum[2] / (-0.5 * loaded)).toBeCloseTo(1, 7);
  });
});

describe('unstable structures', () => {
  it('names the node and direction of a mechanism', () => {
    // A beam on two rollers slides along X.
    const model = cantileverChain(1, 100);
    const roller = { dx: false, rz: false };
    model.supports = [fixed('N0', roller), fixed('N1', roller)];
    expect(() => solveModel(model)).toThrow(/unstable: node N[01] can move along X/);
  });

  it('detects a mechanism hidden by round-off in an inclined member', () => {
    // Same beam at 37 degrees, free to spin about its own axis: no single
    // global DOF has zero stiffness, so the pivot is round-off, not zero.
    const model = cantileverChain(1, 100);
    model.nodes[1] = { id: 'N1', x: 79.86, y: 60.18, z: 13 };
    const pinned = { rx: false, ry: false, rz: false };
    model.supports = [fixed('N0', pinned), fixed('N1', pinned)];
    expect(() => solveModel(model)).toThrow(/unstable/);
  });

  it('says when a node is not connected to anything', () => {
    const model = cantileverChain(2, 100);
    model.nodes.push({ id: 'LOOSE', x: 0, y: 50, z: 0 });
    expect(() => solveModel(model)).toThrow(/Node LOOSE is not connected/);
  });
});

describe('reverseCuthillMcKee', () => {
  it('orders a shuffled chain end to end', () => {
    const order = reverseCuthillMcKee(5, [[3, 0], [0, 4], [4, 1], [1, 2]]);
    expect([order, [...order].reverse()]).toContainEqual([3, 0, 4, 1, 2]);
  });

  it('includes every node of disconnected parts exactly once', () => {
    const order = reverseCuthillMcKee(6, [[0, 1], [2, 3], [3, 4]]);
    expect([...order].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });
});
