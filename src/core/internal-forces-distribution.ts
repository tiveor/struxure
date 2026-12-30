import type { DistributedLoad } from './types';

/**
 * Compute internal forces at stations along a frame element.
 * Uses equilibrium from end-i forces + distributed load effects.
 */

export interface InternalForcesAtPoint {
  /** Parametric position along element (0 to L) */
  x: number;
  /** Axial force */
  N: number;
  /** Shear in local 2 direction */
  V2: number;
  /** Moment about local 3 axis */
  M3: number;
}

export interface ElementEndForces {
  /** Axial at node i (positive = tension) */
  Ni: number;
  /** Shear at node i in local 2 */
  V2i: number;
  /** Moment at node i about local 3 */
  M3i: number;
}

/**
 * Compute internal force distribution along an element.
 *
 * From equilibrium at section x from end i:
 *   N(x)  = Ni                          (constant, no axial dist load)
 *   V2(x) = V2i - wy * x
 *   M3(x) = M3i + V2i * x - wy * x² / 2
 *
 * @param L - Element length
 * @param endForces - Forces at start (node i) in local coords
 * @param wy - Distributed load in local y (0 if none)
 * @param numPoints - Number of stations (returns numPoints + 1 values)
 */
export function getInternalForcesDistribution(
  L: number,
  endForces: ElementEndForces,
  wy: number = 0,
  numPoints: number = 20,
): InternalForcesAtPoint[] {
  const points: InternalForcesAtPoint[] = [];

  for (let i = 0; i <= numPoints; i++) {
    const x = (i / numPoints) * L;

    const N = endForces.Ni;
    const V2 = endForces.V2i - wy * x;
    const M3 = endForces.M3i + endForces.V2i * x - (wy * x * x) / 2;

    points.push({ x, N, V2, M3 });
  }

  return points;
}

/**
 * Find the maximum absolute value along the distribution for a given force component.
 */
export function getMaxAbsValue(
  points: InternalForcesAtPoint[],
  component: 'N' | 'V2' | 'M3',
): number {
  return Math.max(...points.map((p) => Math.abs(p[component])));
}

/** Uniform member load in local axes, all loads on the element added up. */
export interface MemberLoad {
  wx: number;
  wy: number;
  wz: number;
}

/** Internal forces on the cut face at a section, in local axes. */
export interface SectionForces {
  /** Distance from node I */
  x: number;
  /** Axial force, positive = tension */
  N: number;
  /** Shear along local y */
  Vy: number;
  /** Shear along local z */
  Vz: number;
  /** Bending moment about local y (weak axis) */
  My: number;
  /** Bending moment about local z (strong axis), positive = sagging in +y */
  Mz: number;
}

/** Add up every uniform load applied to one element. */
export function totalMemberLoad(loads: readonly DistributedLoad[], elementId: string): MemberLoad {
  const total: MemberLoad = { wx: 0, wy: 0, wz: 0 };
  for (const load of loads) {
    if (load.elementId !== elementId) continue;
    total.wx += load.wx;
    total.wy += load.wy;
    total.wz += load.wz;
  }
  return total;
}

/**
 * Internal forces at a distance x from node I, from equilibrium of the piece
 * between node I and the cut.
 *
 * `startForces` are the solver's end forces at node I: the forces the node
 * exerts on the element. They are NOT internal forces: the internal axial
 * force and moments at node I are their negatives. At x = L the moments equal
 * the solver's end moments at node J.
 */
export function sectionForcesAt(
  startForces: readonly number[],
  load: MemberLoad,
  x: number,
): SectionForces {
  const [fx, fy, fz, , my, mz] = startForces;
  return {
    x,
    N: -(fx + load.wx * x),
    Vy: fy + load.wy * x,
    Vz: fz + load.wz * x,
    My: -(my + fz * x + (load.wz * x * x) / 2),
    Mz: -mz + fy * x + (load.wy * x * x) / 2,
  };
}

/**
 * Internal forces at every section where a component can peak: both ends, plus
 * the points of zero shear inside the span, where the moments are extreme.
 * Exact for uniform loads, so no peak falls between stations.
 */
export function criticalSectionForces(
  startForces: readonly number[],
  load: MemberLoad,
  L: number,
): SectionForces[] {
  const stations = [0, L];
  for (const [shear, w] of [[startForces[1], load.wy], [startForces[2], load.wz]]) {
    const x = -shear / w;
    if (w !== 0 && x > 0 && x < L) stations.push(x);
  }
  return stations.map((x) => sectionForcesAt(startForces, load, x));
}

/** Largest absolute value of one component over a list of sections. */
export function peakAbs(
  sections: readonly SectionForces[],
  component: 'N' | 'Vy' | 'Vz' | 'My' | 'Mz',
): number {
  return Math.max(0, ...sections.map((s) => Math.abs(s[component])));
}

/** Stations for the N / V2 / M3 diagram of an element, from solver end forces. */
export function getElementDiagram(
  startForces: readonly number[],
  load: MemberLoad,
  L: number,
  numPoints: number = 20,
): InternalForcesAtPoint[] {
  return Array.from({ length: numPoints + 1 }, (_, i) => {
    const s = sectionForcesAt(startForces, load, (i / numPoints) * L);
    return { x: s.x, N: s.N, V2: s.Vy, M3: s.Mz };
  });
}
