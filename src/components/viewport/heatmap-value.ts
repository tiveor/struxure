import type { AnalysisResults } from '../../core/types';
import type { DesignCheckResult } from '../../design/types';
import { criticalSectionForces, peakAbs, type MemberLoad } from '../../core/internal-forces-distribution';

const NO_LOAD: MemberLoad = { wx: 0, wy: 0, wz: 0 };

/**
 * Compute heatmap value for an element based on the selected variable. The
 * stresses use the peak forces along the member, which need its load and length.
 */
export function getElementHeatmapValue(
  elementId: string,
  variable: string,
  analysisResults: AnalysisResults | null,
  designResults: readonly DesignCheckResult[],
  nodeI: string,
  nodeJ: string,
  sectionA: number,
  sectionSx: number,
  load: MemberLoad = NO_LOAD,
  length: number = 0,
): number | null {
  if (!analysisResults) return null;

  switch (variable) {
    case 'dc_ratio': {
      const dr = designResults.find((r) => r.elementId === elementId);
      return dr ? dr.ratio : null;
    }
    case 'displacement': {
      const dispI = analysisResults.nodeDisplacements.get(nodeI);
      const dispJ = analysisResults.nodeDisplacements.get(nodeJ);
      if (!dispI || !dispJ) return null;
      const magI = Math.sqrt(dispI[0] ** 2 + dispI[1] ** 2 + dispI[2] ** 2);
      const magJ = Math.sqrt(dispJ[0] ** 2 + dispJ[1] ** 2 + dispJ[2] ** 2);
      return (magI + magJ) / 2;
    }
    case 'axial_stress': {
      const forces = analysisResults.elementForces.get(elementId);
      if (!forces || sectionA === 0) return null;
      return peakAbs(criticalSectionForces(forces.startForces, load, length), 'N') / sectionA;
    }
    case 'combined_stress': {
      const forces = analysisResults.elementForces.get(elementId);
      if (!forces || sectionA === 0) return null;
      // Local z is the strong axis (Ix in the stiffness matrix), so Mz goes with Sx.
      const stresses = criticalSectionForces(forces.startForces, load, length).map(
        (s) => Math.abs(s.N) / sectionA + (sectionSx > 0 ? Math.abs(s.Mz) / sectionSx : 0),
      );
      return Math.max(...stresses);
    }
    default:
      return null;
  }
}
