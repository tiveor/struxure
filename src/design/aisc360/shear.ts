import type { Material, Section } from '../../core/types';
import type { IndicativeNote } from '../types';
import { hssDimensions, steelShape } from './shape';

/** Why a shear result is indicative: the shear area is not known. */
export const SHEAR_AREA_REASON =
  'Steel shear was not checked: the section needs its shape (I, HSS or pipe) ' +
  'and its depth, width and wall thicknesses.';

/** Web shear buckling coefficient Cv2, AISC 360-16 Eq. G2-9 to G2-11. */
function cv2(slenderness: number, kv: number, E: number, Fy: number): number {
  const root = Math.sqrt((kv * E) / Fy);
  if (slenderness <= 1.10 * root) return 1;
  if (slenderness <= 1.37 * root) return (1.10 * root) / slenderness;
  return (1.51 * kv * E) / (slenderness * slenderness * Fy);
}

/**
 * Design shear strength along local y (strong axis, phiVny) and local z (weak
 * axis, phiVnz), AISC 360-16 Chapter G. Null when the dimensions are missing.
 *
 * - I-shapes, web: G2.1 without stiffeners or tension field action (kv = 5.34).
 *   phi = 1.00 for rolled webs with h/tw <= 2.24 sqrt(E/Fy), else 0.90. The web
 *   height is taken as d - 2 tf, slightly conservative.
 * - I-shapes, flanges: G6 with kv = 1.2.
 * - Rectangular HSS: G4 with two webs, h = depth - 3t, kv = 5.
 * - Round HSS and pipe: G5 with Fcr = 0.6 Fy. Shear buckling of very thin or
 *   long tubes (Eq. G5-2) is not checked.
 */
export function shearStrength(
  material: Material,
  section: Section,
): { phiVny: number; phiVnz: number } | null {
  const E = material.E;
  const Fy = material.fy || 50;
  const { d, bf, tf, tw } = section;

  switch (steelShape(section)) {
    case 'I': {
      if (!d || !bf || !tf || !tw) return null;
      const lambdaW = (d - 2 * tf) / tw;
      const stocky = lambdaW <= 2.24 * Math.sqrt(E / Fy);
      const limit = 1.10 * Math.sqrt((5.34 * E) / Fy);
      const cv1 = stocky || lambdaW <= limit ? 1 : limit / lambdaW;
      return {
        phiVny: (stocky ? 1.0 : 0.9) * 0.6 * Fy * d * tw * cv1,
        phiVnz: 0.9 * 0.6 * Fy * 2 * bf * tf * cv2(bf / (2 * tf), 1.2, E, Fy),
      };
    }
    case 'HSS': {
      const dims = hssDimensions(section);
      if (!dims) return null;
      const side = (depth: number) => {
        const h = depth - 3 * dims.t;
        return 0.9 * 0.6 * Fy * 2 * h * dims.t * cv2(h / dims.t, 5, E, Fy);
      };
      return { phiVny: side(dims.H), phiVnz: side(dims.B) };
    }
    case 'pipe': {
      const phiVn = 0.9 * 0.6 * Fy * (section.A / 2);
      return { phiVny: phiVn, phiVnz: phiVn };
    }
    default:
      return null;
  }
}

/** Shear check about both axes; the larger D/C ratio governs. */
export function checkShear(
  Vy: number,
  Vz: number,
  material: Material,
  section: Section,
): { ratio: number; phiVny?: number; phiVnz?: number; indicative?: IndicativeNote } {
  const strength = shearStrength(material, section);
  const demand = Math.max(Math.abs(Vy), Math.abs(Vz));
  if (!strength) {
    return demand < 1e-6 ? { ratio: 0 } : { ratio: 0, indicative: { reason: SHEAR_AREA_REASON } };
  }
  return {
    ratio: Math.max(Math.abs(Vy) / strength.phiVny, Math.abs(Vz) / strength.phiVnz),
    ...strength,
  };
}
