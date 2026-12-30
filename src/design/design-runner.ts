import type { StructuralModel, AnalysisResults } from '../core/types';
import type { DesignCheckResult } from './types';
import { designSteelElement } from './aisc360';
import { designConcreteElement } from './aci318';
import { elementLength } from '../core/local-stiffness';
import { criticalSectionForces, peakAbs, totalMemberLoad } from '../core/internal-forces-distribution';

/**
 * Run design checks on all elements based on their material type.
 */
export function runDesign(
  model: StructuralModel,
  results: AnalysisResults
): DesignCheckResult[] {
  const designResults: DesignCheckResult[] = [];
  const nodeMap = new Map(model.nodes.map((n) => [n.id, n]));
  const materialMap = new Map(model.materials.map((m) => [m.id, m]));
  const sectionMap = new Map(model.sections.map((s) => [s.id, s]));

  for (const elem of model.elements) {
    const material = materialMap.get(elem.materialId);
    const section = sectionMap.get(elem.sectionId);
    const forces = results.elementForces.get(elem.id);
    const nodeI = nodeMap.get(elem.nodeI);
    const nodeJ = nodeMap.get(elem.nodeJ);

    if (!material || !section || !forces || !nodeI || !nodeJ) continue;

    const L = elementLength(nodeI, nodeJ);

    // Internal forces at both ends and at the points of zero shear in between,
    // so the midspan moment of a member with a distributed load is checked too.
    // N is positive in tension. An axial member load can leave one end in
    // tension and the other in compression, so both are checked.
    const load = totalMemberLoad(model.distributedLoads, elem.id);
    const cuts = criticalSectionForces(forces.startForces, load, L);
    const maxTension = Math.max(0, ...cuts.map((s) => s.N));
    const maxCompression = Math.max(0, ...cuts.map((s) => -s.N));
    const maxAxial = Math.max(maxTension, maxCompression);
    const maxShear = peakAbs(cuts, 'Vy');
    const maxMoment = peakAbs(cuts, 'Mz');

    if (material.type === 'steel') {
      const result = designSteelElement(
        elem.id,
        maxTension,
        maxCompression,
        maxMoment,
        material,
        section,
        L,
        { momentY: peakAbs(cuts, 'My'), shearY: maxShear, shearZ: peakAbs(cuts, 'Vz') }
      );
      designResults.push(result);
    } else if (material.type === 'concrete') {
      // Statically consistent (P, Mz, My) sets at each critical section for the
      // reinforced column check, P positive in compression.
      const columnDemands = cuts.map((s) => ({ P: -s.N, Mx: s.Mz, My: s.My }));
      const result = designConcreteElement(
        elem.id,
        maxAxial,
        maxShear,
        maxMoment,
        material,
        section,
        columnDemands
      );
      designResults.push(result);
    }
  }

  return designResults;
}
