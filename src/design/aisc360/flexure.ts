import type { Material, Section } from '../../core/types';
import type { IndicativeNote } from '../types';
import { hssDimensions, steelShape } from './shape';

/** Why a flexure ratio is indicative. Shown wherever the ratio is. */
export const NONCOMPACT_WEB_REASON =
  'Web is noncompact or slender for flexure (h/tw > 3.76 sqrt(E/Fy)). ' +
  'AISC 360 F4/F5 are not implemented, so the capacity assumes a compact web.';

export const SLENDER_TUBE_REASON =
  'Tube wall is slender for flexure (AISC 360 Table B4.1b). The capacity is an ' +
  'estimate from a reduced section, not a full F7 or F8 check.';

export const UNCLASSIFIED_SHAPE_REASON =
  'Steel section without an I, HSS or pipe shape. Flexure uses the I-shape ' +
  'equations of AISC 360 F2, which may not apply to it.';

export const MISSING_DIMENSIONS_REASON =
  'Steel section without its depth, width or thicknesses. The flexure ' +
  'capacity uses assumed dimensions.';

export type Compactness = 'compact' | 'noncompact' | 'slender';

export interface IShapeSlenderness {
  /** Flange width-to-thickness ratio bf / (2 tf) */
  lambdaF: number;
  /** Table B4.1b case 10: 0.38 sqrt(E/Fy) */
  lambdaPf: number;
  /** Table B4.1b case 10: 1.0 sqrt(E/Fy) */
  lambdaRf: number;
  flange: Compactness;
  /**
   * Web ratio h / tw, or undefined without d. h is taken as d - 2 tf, the
   * clear distance between flanges. The Specification deducts the fillets
   * too, so this is slightly conservative.
   */
  lambdaW?: number;
  /** Table B4.1b case 15: 3.76 sqrt(E/Fy) */
  lambdaPw: number;
  web?: Compactness;
}

/**
 * Flange and web slenderness of an I-shape in flexure, AISC 360-16 Table
 * B4.1b cases 10 and 15. Null when bf or tf is missing.
 */
export function iShapeSlenderness(section: Section, E: number, Fy: number): IShapeSlenderness | null {
  const { bf, tf, tw, d } = section;
  if (!bf || !tf) return null;
  const root = Math.sqrt(E / Fy);
  const lambdaF = bf / (2 * tf);
  const lambdaPf = 0.38 * root;
  const lambdaRf = 1.0 * root;
  const lambdaPw = 3.76 * root;
  const lambdaRw = 5.70 * root;
  const flange: Compactness =
    lambdaF <= lambdaPf ? 'compact' : lambdaF <= lambdaRf ? 'noncompact' : 'slender';
  const result: IShapeSlenderness = { lambdaF, lambdaPf, lambdaRf, flange, lambdaPw };
  if (d && tw) {
    const lambdaW = (d - 2 * tf) / tw;
    result.lambdaW = lambdaW;
    result.web = lambdaW <= lambdaPw ? 'compact' : lambdaW <= lambdaRw ? 'noncompact' : 'slender';
  }
  return result;
}

export interface FlexureResult {
  ratio: number;
  phiMn: number;
  indicative?: IndicativeNote;
}

const PHI_B = 0.90;

/** Nominal capacity, plus the reason when it is only an estimate. */
interface NominalMoment {
  Mn: number;
  reason?: string;
}

function toResult(Mu: number, { Mn, reason }: NominalMoment): FlexureResult {
  const phiMn = PHI_B * Mn;
  const ratio = Math.abs(Mu) < 1e-10 ? 0 : Math.abs(Mu) / phiMn;
  return reason ? { ratio, phiMn, indicative: { reason } } : { ratio, phiMn };
}

/**
 * Lateral-torsional buckling properties of a doubly symmetric I-shape, AISC
 * 360-16 F2 with c = 1:
 *   ho  = d - tf
 *   rts = sqrt(sqrt(Iy Cw) / Sx) with Cw = Iy ho^2 / 4, so rts^2 = Iy ho / (2 Sx)
 *   Lp  Eq. F2-5, Lr  Eq. F2-6
 */
export function ltbProperties(
  section: Section, E: number, Fy: number, Sx: number, depth: number,
): { Lp: number; Lr: number; rts: number; torsion: number } {
  const ho = depth - (section.tf || 0);
  const ry = section.ry || Math.sqrt(section.Iy / section.A);
  const rts = Math.sqrt((section.Iy * ho) / (2 * Sx));
  const torsion = section.J / (Sx * ho); // J c / (Sx ho)
  const Lp = 1.76 * ry * Math.sqrt(E / Fy);
  const Lr = 1.95 * rts * (E / (0.7 * Fy)) *
    Math.sqrt(torsion + Math.sqrt(torsion * torsion + 6.76 * Math.pow((0.7 * Fy) / E, 2)));
  return { Lp, Lr, rts, torsion };
}

/** F2 (yielding, LTB) and F3 (flange local buckling), strong axis, Cb = 1.0. */
function iShapeMajor(section: Section, E: number, Fy: number, Lb: number): NominalMoment {
  const depth = section.d || 12;
  const Sx = section.Sx || section.Ix / (depth / 2);
  const Mp = Fy * (section.Zx || Sx * 1.12);
  const { Lp, Lr, rts, torsion } = ltbProperties(section, E, Fy, Sx, depth);

  let Mn = Mp;
  if (Lb > Lr) {
    // Elastic LTB (Eq. F2-3 and F2-4)
    const slenderness = (Lb / rts) ** 2;
    const Fcr = ((Math.PI ** 2 * E) / slenderness) * Math.sqrt(1 + 0.078 * torsion * slenderness);
    Mn = Math.min(Fcr * Sx, Mp);
  } else if (Lb > Lp) {
    // Inelastic LTB (Eq. F2-2)
    Mn = Math.min(Mp - (Mp - 0.7 * Fy * Sx) * ((Lb - Lp) / (Lr - Lp)), Mp);
  }

  let reason: string | undefined;
  const slender = steelShape(section) === 'I' ? iShapeSlenderness(section, E, Fy) : null;
  if (slender) {
    const { lambdaF: lambda, lambdaPf, lambdaRf } = slender;
    if (slender.flange === 'noncompact') {
      // Compression flange local buckling, noncompact flange (Eq. F3-1)
      Mn = Math.min(Mn, Mp - (Mp - 0.7 * Fy * Sx) * ((lambda - lambdaPf) / (lambdaRf - lambdaPf)));
    } else if (slender.flange === 'slender') {
      // Compression flange local buckling, slender flange (Eq. F3-2), with
      // kc = 4 / sqrt(h/tw) kept between 0.35 and 0.76. Without the web
      // ratio the lower bound 0.35 is used.
      const kc = slender.lambdaW ? Math.min(0.76, Math.max(0.35, 4 / Math.sqrt(slender.lambdaW))) : 0.35;
      Mn = Math.min(Mn, (0.9 * E * kc * Sx) / (lambda * lambda));
    }
    if (slender.web && slender.web !== 'compact') reason = NONCOMPACT_WEB_REASON;
  }

  if (steelShape(section) !== 'I') reason = UNCLASSIFIED_SHAPE_REASON;
  else if (!section.d || !slender) reason = MISSING_DIMENSIONS_REASON;
  return { Mn, reason };
}

/** F6 (yielding, flange local buckling), I-shape bent about its weak axis. */
function iShapeMinor(section: Section, E: number, Fy: number): NominalMoment {
  const width = section.bf || section.b || section.d || 12;
  const Sy = section.Sy || section.Iy / (width / 2);
  // Eq. F6-1. Without Zy, the 1.5 of two rectangular flanges.
  const Mp = Math.min(Fy * (section.Zy || 1.5 * Sy), 1.6 * Fy * Sy);
  const isI = steelShape(section) === 'I';
  const slender = isI ? iShapeSlenderness(section, E, Fy) : null;
  if (!slender) return { Mn: Mp, reason: isI ? MISSING_DIMENSIONS_REASON : UNCLASSIFIED_SHAPE_REASON };

  const { lambdaF: lambda, lambdaPf, lambdaRf } = slender;
  if (slender.flange === 'noncompact') {
    // Eq. F6-2
    return { Mn: Mp - (Mp - 0.7 * Fy * Sy) * ((lambda - lambdaPf) / (lambdaRf - lambdaPf)) };
  }
  // Eq. F6-3 and F6-4 for a slender flange
  return { Mn: slender.flange === 'slender' ? Math.min(Mp, (0.69 * E * Sy) / (lambda * lambda)) : Mp };
}

/**
 * F7, rectangular HSS: yielding, flange and web local buckling, and
 * lateral-torsional buckling about the strong axis (a square tube, or one bent
 * about its weak axis, has none). Flat widths are taken as the outside
 * dimension minus 3t (B4.1b(d)).
 */
function hssMoment(section: Section, E: number, Fy: number, Lb: number, axis: 'major' | 'minor'): NominalMoment {
  const dims = hssDimensions(section);
  const major = axis === 'major';
  const I = major ? section.Ix : section.Iy;
  const depth = dims ? (major ? dims.H : dims.B) : 12;
  const width = dims ? (major ? dims.B : dims.H) : 12;
  const S = (major ? section.Sx : section.Sy) || I / (depth / 2);
  const Mp = Fy * ((major ? section.Zx : section.Zy) || 1.12 * S);
  if (!dims) return { Mn: Mp, reason: MISSING_DIMENSIONS_REASON };

  const { t } = dims;
  const root = Math.sqrt(E / Fy);
  const flat = width - 3 * t;
  const lambdaF = flat / t;
  const lambdaW = (depth - 3 * t) / t;
  let Mn = Mp;
  let reason: string | undefined;

  if (lambdaF > 1.40 * root) {
    // Eq. F7-3 and F7-4. The ineffective width is removed from both flanges,
    // which keeps the section symmetric and is conservative.
    const be = Math.min(flat, 1.92 * t * root * (1 - (0.38 / lambdaF) * root));
    const Ie = I - 2 * (flat - be) * t * ((depth - t) / 2) ** 2;
    Mn = Math.min(Mn, (Fy * Ie) / (depth / 2));
    reason = SLENDER_TUBE_REASON;
  } else if (lambdaF > 1.12 * root) {
    Mn = Math.min(Mn, Mp - (Mp - Fy * S) * ((3.57 * lambdaF) / root - 4.0)); // Eq. F7-2
  }

  if (lambdaW > 5.70 * root) {
    // Slender webs are not implemented.
    Mn = Math.min(Mn, Fy * S);
    reason = SLENDER_TUBE_REASON;
  } else if (lambdaW > 2.42 * root) {
    Mn = Math.min(Mn, Mp - (Mp - Fy * S) * ((0.305 * lambdaW) / root - 0.738)); // Eq. F7-6
  }

  if (major && dims.H > dims.B) {
    const ry = section.ry || Math.sqrt(section.Iy / section.A);
    const rootJA = Math.sqrt(section.J * section.A);
    const Lp = (0.13 * E * ry * rootJA) / Mp;            // Eq. F7-12
    const Lr = (2 * E * ry * rootJA) / (0.7 * Fy * S);   // Eq. F7-13
    if (Lb > Lr) {
      Mn = Math.min(Mn, (2 * E * rootJA) / (Lb / ry));   // Eq. F7-11
    } else if (Lb > Lp) {
      Mn = Math.min(Mn, Mp - (Mp - 0.7 * Fy * S) * ((Lb - Lp) / (Lr - Lp))); // Eq. F7-10
    }
  }

  return { Mn, reason };
}

/** F8, round HSS and pipe: yielding and local buckling. No LTB. */
function pipeMoment(section: Section, E: number, Fy: number): NominalMoment {
  const D = section.d || section.bf || 12;
  const S = section.Sx || section.Ix / (D / 2);
  const Mp = Fy * (section.Zx || 1.27 * S);
  const t = section.tw || section.tf;
  if (!section.d || !t) return { Mn: Mp, reason: MISSING_DIMENSIONS_REASON };
  const lambda = D / t;
  if (lambda <= (0.07 * E) / Fy) return { Mn: Mp };
  if (lambda <= (0.31 * E) / Fy) {
    return { Mn: Math.min(Mp, ((0.021 * E) / lambda + Fy) * S) }; // Eq. F8-2
  }
  return { Mn: ((0.33 * E) / lambda) * S, reason: SLENDER_TUBE_REASON }; // Eq. F8-3, F8-4
}

/**
 * AISC 360-16 Chapter F, flexure about the strong axis (local z).
 *
 * I-shapes use F2 and F3, rectangular HSS F7, round HSS and pipe F8.
 * phi = 0.90 (LRFD) and Cb = 1.0, which is conservative for any moment that
 * varies along the member. Results outside those sections, or that need a
 * dimension the section does not have, are flagged indicative.
 *
 * phiMn depends on the section and the unbraced length, not on the demand, so
 * it is reported even when there is no moment to check.
 */
export function checkFlexure(
  Mu: number,         // Required moment (kip-in, any sign)
  material: Material,
  section: Section,
  Lb: number           // Unbraced length (in)
): FlexureResult {
  const E = material.E;
  const Fy = material.fy || 50;
  switch (steelShape(section)) {
    case 'HSS': return toResult(Mu, hssMoment(section, E, Fy, Lb, 'major'));
    case 'pipe': return toResult(Mu, pipeMoment(section, E, Fy));
    default: return toResult(Mu, iShapeMajor(section, E, Fy, Lb));
  }
}

/** AISC 360-16 Chapter F, flexure about the weak axis (local y): F6, F7, F8. */
export function checkFlexureWeak(Mu: number, material: Material, section: Section): FlexureResult {
  const E = material.E;
  const Fy = material.fy || 50;
  switch (steelShape(section)) {
    case 'HSS': return toResult(Mu, hssMoment(section, E, Fy, 0, 'minor'));
    case 'pipe': return toResult(Mu, pipeMoment(section, E, Fy));
    default: return toResult(Mu, iShapeMinor(section, E, Fy));
  }
}
