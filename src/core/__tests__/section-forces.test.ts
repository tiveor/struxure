import { describe, it, expect } from 'vitest';
import { solveModel } from '../solver';
import {
  criticalSectionForces, getElementDiagram, peakAbs, sectionForcesAt, totalMemberLoad,
} from '../internal-forces-distribution';
import type { StructuralModel, Support, NodalLoad } from '../types';

/**
 * Internal forces along a member, from solver end forces, against AISC Manual
 * Table 3-23 beam formulas. Going through solveModel pins the sign convention
 * between the solver (forces of the node on the element) and internal forces.
 */

const L = 240;

function beam(supports: Support[], extra: Partial<StructuralModel>): StructuralModel {
  return {
    nodes: [{ id: 'A', x: 0, y: 0, z: 0 }, { id: 'B', x: L, y: 0, z: 0 }],
    elements: [{ id: 'E', nodeI: 'A', nodeJ: 'B', materialId: 'm', sectionId: 's', betaAngle: 0 }],
    materials: [{ id: 'm', name: 'S', type: 'steel', E: 29000, G: 11200, density: 0, fy: 50 }],
    sections: [{ id: 's', name: 'W12x26', A: 7.65, Ix: 204, Iy: 17.3, J: 0.3 }],
    supports, nodalLoads: [], distributedLoads: [], ...extra,
  };
}
const support = (nodeId: string, free: Partial<Support> = {}): Support => ({
  nodeId, dx: true, dy: true, dz: true, rx: true, ry: true, rz: true, ...free,
});
const nodal = (f: Partial<NodalLoad>): NodalLoad => ({
  id: 'P', nodeId: 'B', fx: 0, fy: 0, fz: 0, mx: 0, my: 0, mz: 0, ...f,
});

function run(model: StructuralModel) {
  const { startForces, endForces } = solveModel(model).elementForces.get('E')!;
  const load = totalMemberLoad(model.distributedLoads, 'E');
  return { startForces, endForces, load, cuts: criticalSectionForces(startForces, load, L) };
}

describe('internal forces along a member', () => {
  it('simple beam, uniform load: wL^2/8 at midspan and zero at both ends (case 1)', () => {
    const model = beam([support('A', { rz: false }), support('B', { rz: false })], {
      distributedLoads: [{ id: 'w', elementId: 'E', wx: 0, wy: -1, wz: 0 }],
    });
    const { startForces, load, cuts } = run(model);
    expect(peakAbs(cuts, 'Mz')).toBeCloseTo((1 * L * L) / 8, 6); // 7200
    expect(peakAbs(cuts, 'Vy')).toBeCloseTo(L / 2, 6);

    const diagram = getElementDiagram(startForces, load, L, 20);
    expect(diagram[0].M3).toBeCloseTo(0, 6);
    expect(diagram[10].M3).toBeCloseTo(7200, 6);
    expect(diagram[20].M3).toBeCloseTo(0, 6);
    expect(diagram[20].V2).toBeCloseTo(-120, 6);
  });

  it('cantilever, tip load: PL at the support and zero at the tip (case 22)', () => {
    const { startForces, load } = run(beam([support('A')], { nodalLoads: [nodal({ fy: -10 })] }));
    const diagram = getElementDiagram(startForces, load, L, 4);
    expect(diagram[0].M3).toBeCloseTo(-2400, 6);
    expect(diagram[4].M3).toBeCloseTo(0, 6);
  });

  it('propped cantilever: 9wL^2/128 in the span and wL^2/8 at the support (case 12)', () => {
    const model = beam([support('A'), support('B', { rz: false })], {
      distributedLoads: [{ id: 'w', elementId: 'E', wx: 0, wy: -1, wz: 0 }],
    });
    const { cuts } = run(model);
    expect(cuts).toHaveLength(3);
    expect(cuts[2].x).toBeCloseTo((5 / 8) * L, 6);
    expect(cuts[2].Mz).toBeCloseTo((9 * L * L) / 128, 5);
    expect(peakAbs(cuts, 'Mz')).toBeCloseTo((L * L) / 8, 5);
  });

  it('matches the solver end forces at node J for a general load', () => {
    const model = beam([support('A')], {
      nodalLoads: [nodal({ fx: 3, fy: -4, fz: 5, my: 60, mz: -70 })],
      distributedLoads: [
        { id: 'a', elementId: 'E', wx: 0.1, wy: -0.2, wz: 0.3 },
        { id: 'b', elementId: 'E', wx: 0.05, wy: 0.1, wz: -0.1 },
      ],
    });
    const { startForces, endForces, load } = run(model);
    const s = sectionForcesAt(startForces, load, L);
    // The face at node J has the element's own outward normal, so internal
    // forces there equal the end forces.
    [s.N, s.Vy, s.Vz, s.My, s.Mz].forEach((v, i) => {
      const dof = [0, 1, 2, 4, 5][i];
      expect(Math.abs(v)).toBeCloseTo(Math.abs(endForces[dof]), 5);
    });
    expect(s.N).toBeCloseTo(endForces[0], 6);
    expect(s.My).toBeCloseTo(endForces[4], 5);
    expect(s.Mz).toBeCloseTo(endForces[5], 5);
  });
});
