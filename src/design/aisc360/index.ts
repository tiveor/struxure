import type { Material, Section } from '../../core/types';
import type { IndicativeNote, SteelDesignResult } from '../types';
import { checkTension } from './tension';
import { checkCompression } from './compression';
import { checkFlexure, checkFlexureWeak } from './flexure';
import { checkShear } from './shear';
import { checkCombined } from './combined';

/**
 * Full AISC 360 design check for a steel element.
 *
 * @param elementId Element ID
 * @param tensionForce Governing axial tension along the member (kips, >= 0)
 * @param compressionForce Governing axial compression along the member (kips, >= 0)
 * @param momentZ Governing moment about local z (strong axis) along the member
 * @param material Steel material
 * @param section Section properties
 * @param L Element length (unbraced length)
 * @param other Weak-axis moment and shears, governing values along the member
 */
export function designSteelElement(
  elementId: string,
  tensionForce: number,
  compressionForce: number,
  momentZ: number,
  material: Material,
  section: Section,
  L: number,
  other: { momentY?: number; shearY?: number; shearZ?: number } = {}
): SteelDesignResult {
  // Tension check
  const { ratio: tensionRatio } = checkTension(tensionForce, material, section);

  // Compression check
  const { ratio: compressionRatio } = checkCompression(compressionForce, material, section, L, L);

  // Flexure check
  const flexure = checkFlexure(momentZ, material, section, L);
  const flexureRatio = flexure.ratio;
  const flexureY = checkFlexureWeak(other.momentY ?? 0, material, section);
  const flexureRatioY = flexureY.ratio;

  // Shear check (Chapter G), not part of the P-M interaction
  const shear = checkShear(other.shearY ?? 0, other.shearZ ?? 0, material, section);

  // Axial ratio for the combined check: the governing one of tension and
  // compression, each taken against its own capacity.
  const axialRatio = Math.max(tensionRatio, compressionRatio);

  // Combined interaction check
  const combinedRatio = checkCombined(axialRatio, flexureRatio, flexureRatioY);

  const governingRatio = Math.max(
    tensionRatio, compressionRatio, flexureRatio, flexureRatioY, combinedRatio, shear.ratio,
  );

  // A capacity that is only an estimate matters when there is demand on it.
  const indicative: IndicativeNote | undefined =
    (Math.abs(momentZ) > 1e-6 ? flexure.indicative : undefined) ??
    (Math.abs(other.momentY ?? 0) > 1e-6 ? flexureY.indicative : undefined) ??
    shear.indicative;

  return {
    elementId,
    material: 'steel',
    ratio: governingRatio,
    status: governingRatio <= 1.0 ? 'pass' : 'fail',
    details: {
      tensionRatio,
      compressionRatio,
      flexureRatio,
      flexureRatioY,
      shearRatio: shear.ratio,
      combinedRatio,
      governingCheck: governingRatio,
    },
    ...(indicative ? { indicative } : {}),
  };
}
