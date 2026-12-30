import { describe, it, expect } from 'vitest';
import type { Material, Section } from '../../core/types';
import { checkTension } from '../aisc360/tension';
import { checkCompression } from '../aisc360/compression';
import { checkFlexure, checkFlexureWeak, ltbProperties, iShapeSlenderness, NONCOMPACT_WEB_REASON, UNCLASSIFIED_SHAPE_REASON } from '../aisc360/flexure';
import { checkShear, SHEAR_AREA_REASON } from '../aisc360/shear';
import { AISC_SECTIONS, aiscToSection, librarySection } from '../../data/aisc-sections';
import { EURO_SECTIONS, euroToSection } from '../../data/euro-sections';
import { checkCombined } from '../aisc360/combined';
import { designSteelElement } from '../aisc360';

/**
 * Validation tests for the AISC 360 checks.
 *
 * Each capacity below is compared against a value tabulated in the AISC Steel
 * Construction Manual (15th ed.), so the reference is independent of this
 * implementation. Each check returns the capacity it used alongside the
 * demand/capacity ratio, so the tabulated value is asserted directly; the
 * ratio at a demand equal to that capacity must still come back as 1.0.
 *
 * Section properties are from AISC Manual Table 1-1 (W-shapes).
 */

const KSI_TO_MPA = 6.894757293168361;
const KIPIN_TO_KNM = 4.4482216152605 * 0.0254;

const A992: Material = {
  id: 'steel-A992', name: 'A992 Steel', type: 'steel',
  E: 29000, G: 11200, density: 0.000284, fy: 50, fu: 65,
};

const W12x26: Section = {
  id: 'W12x26', name: 'W12x26',
  A: 7.65, Ix: 204, Iy: 17.3, J: 0.3,
  Sx: 33.4, Sy: 5.48, Zx: 37.2, Zy: 8.17,
  rx: 5.17, ry: 1.51, d: 12.2, bf: 6.49, tf: 0.38, tw: 0.23,
};

const W10x49: Section = {
  id: 'W10x49', name: 'W10x49',
  A: 14.4, Ix: 272, Iy: 93.4, J: 1.39,
  Sx: 54.6, Sy: 18.7, Zx: 60.4, Zy: 28.3,
  rx: 4.35, ry: 2.54, d: 10.0, bf: 10.0, tf: 0.56, tw: 0.34,
};

const W18x50: Section = {
  id: 'W18x50', name: 'W18x50',
  A: 14.7, Ix: 800, Iy: 40.1, J: 1.24,
  Sx: 88.9, Sy: 10.7, Zx: 101, Zy: 16.6,
  rx: 7.38, ry: 1.65, d: 17.99, bf: 7.495, tf: 0.57, tw: 0.355,
};

describe('AISC 360 Chapter D — tension', () => {
  // Manual Table 5-1, W12x26, Fy = 50 ksi: phi*Pn = 344 kips (yielding on Ag).
  const PHI_PN = 0.9 * 50 * 7.65; // 344.25 kips

  it('returns the tabulated yielding capacity', () => {
    expect(checkTension(PHI_PN, A992, W12x26).phiPn).toBeCloseTo(344, 0);
  });

  it('reports the capacity whatever the demand is', () => {
    // phi*Pn is a property of the section, so it does not move with Pu and is
    // still reported when the member is in compression.
    expect(checkTension(0, A992, W12x26).phiPn).toBeCloseTo(344, 0);
    expect(checkTension(-200, A992, W12x26).phiPn).toBeCloseTo(344, 0);
  });

  it('reaches D/C = 1.0 at the tabulated yielding capacity', () => {
    expect(PHI_PN).toBeCloseTo(344, 0);
    expect(checkTension(PHI_PN, A992, W12x26).ratio).toBeCloseTo(1.0, 6);
  });

  it('scales linearly with demand', () => {
    expect(checkTension(PHI_PN / 2, A992, W12x26).ratio).toBeCloseTo(0.5, 6);
  });

  it('reports no demand for a compressive axial force', () => {
    expect(checkTension(-200, A992, W12x26).ratio).toBe(0);
  });
});

describe('AISC 360 Chapter E — compression', () => {
  // Manual Table 4-1, W10x49, Fy = 50 ksi, KL = 14 ft about the weak axis:
  // phi_c*Pn = 471 kips. Weak-axis buckling governs (KL/ry = 66.1 > KL/rx = 38.6).
  const KL = 14 * 12; // in

  it('returns the tabulated capacity for KL = 14 ft', () => {
    expect(checkCompression(0, A992, W10x49, KL, KL).phiPn).toBeCloseTo(471, 0);
  });

  it('matches the tabulated capacity for KL = 14 ft', () => {
    // Demand set to the tabulated capacity must give a ratio of 1.0.
    const { ratio } = checkCompression(471, A992, W10x49, KL, KL);
    expect(ratio).toBeCloseTo(1.0, 2);
  });

  it('uses the inelastic branch below the 4.71*sqrt(E/Fy) limit', () => {
    // 4.71*sqrt(29000/50) = 113.4; KL/ry here is 66.1, so Eq. E3-2 applies.
    const slenderness = KL / W10x49.ry!;
    expect(slenderness).toBeLessThan(4.71 * Math.sqrt(29000 / 50));

    // Eq. E3-2 worked by hand: Fe = pi^2*E/(KL/r)^2, Fcr = 0.658^(Fy/Fe)*Fy.
    const Fe = (Math.PI ** 2 * 29000) / slenderness ** 2;
    const Fcr = 0.658 ** (50 / Fe) * 50;
    const phiPn = 0.9 * Fcr * W10x49.A;
    expect(phiPn).toBeCloseTo(471, 0);
    expect(checkCompression(0, A992, W10x49, KL, KL).phiPn).toBeCloseTo(phiPn, 12);
    expect(checkCompression(phiPn, A992, W10x49, KL, KL).ratio).toBeCloseTo(1.0, 6);
  });

  it('switches to elastic buckling for a very slender member', () => {
    // KL/ry = 480/2.54 = 189 > 113.4, so Eq. E3-3 (Fcr = 0.877*Fe) governs.
    const KLlong = 480;
    const Fe = (Math.PI ** 2 * 29000) / (KLlong / W10x49.ry!) ** 2;
    const phiPn = 0.9 * 0.877 * Fe * W10x49.A;
    expect(checkCompression(0, A992, W10x49, KLlong, KLlong).phiPn).toBeCloseTo(phiPn, 12);
    expect(checkCompression(phiPn, A992, W10x49, KLlong, KLlong).ratio).toBeCloseTo(1.0, 6);
  });

  it('takes the governing axis, not the axis it was given first', () => {
    // Bracing the weak axis at mid-height must raise capacity: strong axis governs.
    const braced = checkCompression(400, A992, W10x49, KL, KL / 2);
    const unbraced = checkCompression(400, A992, W10x49, KL, KL);
    expect(braced.ratio).toBeLessThan(unbraced.ratio);
    expect(braced.phiPn).toBeGreaterThan(unbraced.phiPn);
  });

  it('reports no demand for a tensile axial force', () => {
    expect(checkCompression(-200, A992, W10x49, KL, KL).ratio).toBe(0);
  });
});

describe('AISC 360 Chapter F — flexure', () => {
  // Manual Table 3-2, W18x50, Fy = 50 ksi: phi_b*Mp = 379 kip-ft, Lp = 5.83 ft.
  const PHI_MP = 0.9 * 50 * 101; // 4545 kip-in = 378.75 kip-ft
  const LP = 1.76 * 1.65 * Math.sqrt(29000 / 50); // 69.9 in = 5.83 ft

  it('matches the tabulated plastic moment', () => {
    expect(PHI_MP / 12).toBeCloseTo(379, 0);
  });

  it('matches the tabulated Lp', () => {
    expect(LP / 12).toBeCloseTo(5.83, 2);
  });

  it('returns the tabulated plastic moment as the capacity', () => {
    expect(checkFlexure(0, A992, W18x50, LP - 1).phiMn / 12).toBeCloseTo(379, 0);
  });

  it('yielding governs when Lb <= Lp', () => {
    expect(checkFlexure(PHI_MP, A992, W18x50, LP - 1).ratio).toBeCloseTo(1.0, 6);
  });

  it('capacity falls off once Lb exceeds Lp', () => {
    const atLp = checkFlexure(PHI_MP, A992, W18x50, LP - 1);
    const beyond = checkFlexure(PHI_MP, A992, W18x50, LP * 2);
    expect(beyond.ratio).toBeGreaterThan(atLp.ratio);
    expect(beyond.phiMn).toBeLessThan(atLp.phiMn);
  });

  it('capacity decreases monotonically with unbraced length', () => {
    const lengths = [LP, LP * 1.5, LP * 2, LP * 3, LP * 5];
    const checks = lengths.map((Lb) => checkFlexure(PHI_MP, A992, W18x50, Lb));
    for (let i = 1; i < checks.length; i++) {
      expect(checks[i].ratio).toBeGreaterThanOrEqual(checks[i - 1].ratio);
      expect(checks[i].phiMn).toBeLessThanOrEqual(checks[i - 1].phiMn);
    }
  });

  it('never reports a capacity above Mp', () => {
    // Eq. F2-2 and F2-3 are both capped at Mp, so the ratio cannot go below
    // the fully braced value no matter how short the unbraced length.
    expect(checkFlexure(PHI_MP, A992, W18x50, 1).phiMn).toBeCloseTo(PHI_MP, 6);
    expect(checkFlexure(PHI_MP, A992, W18x50, 1).ratio).toBeCloseTo(1.0, 6);
  });

  it('is sign-independent', () => {
    expect(checkFlexure(-2000, A992, W18x50, 60).ratio).toBeCloseTo(
      checkFlexure(2000, A992, W18x50, 60).ratio, 12,
    );
  });

  it('reports no demand for zero moment, but still a capacity', () => {
    const { ratio, phiMn } = checkFlexure(0, A992, W18x50, 60);
    expect(ratio).toBe(0);
    expect(phiMn).toBeGreaterThan(0);
  });
});

describe('AISC 360-16 F3 — I-shapes with noncompact or slender flanges', () => {
  // W14x90, AISC Manual Table 1-1. bf/2tf = 10.2 exceeds lambda_pf = 9.15 at
  // Fy = 50 ksi, so Table 3-2 marks it noncompact (note f) and tabulates
  // phi_b*Mpx = 574 kip-ft, below phi*Fy*Zx = 589 kip-ft.
  const W14x90: Section = {
    id: 'W14x90', name: 'W14x90', shape: 'I',
    A: 26.5, Ix: 999, Iy: 362, J: 4.06,
    Sx: 143, Sy: 49.9, Zx: 157, Zy: 75.6,
    rx: 6.14, ry: 3.70, d: 14.0, bf: 14.5, tf: 0.710, tw: 0.440,
  };

  it('classifies the W14x90 flange as noncompact per Table B4.1b', () => {
    const s = iShapeSlenderness(W14x90, 29000, 50)!;
    expect(s.lambdaF).toBeCloseTo(10.21, 2);
    expect(s.lambdaPf).toBeCloseTo(9.15, 2);  // 0.38 sqrt(E/Fy)
    expect(s.lambdaRf).toBeCloseTo(24.08, 2); // 1.0 sqrt(E/Fy)
    expect(s.flange).toBe('noncompact');
    expect(s.web).toBe('compact');
  });

  it('matches the tabulated W14x90 capacity with Eq. F3-1', () => {
    // Hand calc, Lb <= Lp so LTB does not govern:
    //   Mp = 50 * 157 = 7850 kip-in, 0.7 Fy Sx = 35 * 143 = 5005 kip-in
    //   Mn = 7850 - (7850 - 5005)(10.211 - 9.152)/(24.083 - 9.152) = 7648 kip-in
    //   phi Mn = 0.9 * 7648 = 6883 kip-in = 573.6 kip-ft (Manual: 574)
    const { phiMn } = checkFlexure(0, A992, W14x90, 12);
    expect(phiMn).toBeCloseTo(6883.3, 0);
    expect(phiMn / 12).toBeCloseTo(574, 0);
    expect(phiMn).toBeLessThan(0.9 * 50 * 157);
  });

  it('applies Eq. F3-1 to a noncompact HEA 300 in SI units', () => {
    // HEA 300, S355-class steel taken as Fy = 345 MPa, E = 200000 MPa.
    // Wpl,y = 1383 cm3, Wel,y = 1260 cm3, b/2tf = 300/28 = 10.714.
    //   lambda_pf = 0.38 sqrt(200000/345) = 9.149, lambda_rf = 24.077
    //   Mp = 345 * 1383e3 = 477.1 kN-m, 0.7 Fy Sx = 0.7 * 345 * 1260e3 = 304.3 kN-m
    //   Mn = 477.1 - (477.1 - 304.3)(10.714 - 9.149)/(24.077 - 9.149) = 459.0 kN-m
    //   phi Mn = 413.1 kN-m
    const hea300 = euroToSection(EURO_SECTIONS.find((s) => s.name === 'HEA300')!);
    const steel345: Material = {
      ...A992,
      E: 200000 / KSI_TO_MPA,
      fy: 345 / KSI_TO_MPA,
    };
    const { phiMn } = checkFlexure(0, steel345, hea300, 12);
    expect(phiMn * KIPIN_TO_KNM).toBeCloseTo(0.9 * 459.0, 0);
    // Without F3 the capacity would be phi Mp = 429.4 kN-m.
    expect(phiMn * KIPIN_TO_KNM).toBeLessThan(0.9 * 477.1);
  });

  it('leaves a compact IPE 300 at phi Mp', () => {
    const ipe300 = euroToSection(EURO_SECTIONS.find((s) => s.name === 'IPE300')!);
    expect(checkFlexure(0, A992, ipe300, 12).phiMn).toBeCloseTo(0.9 * 50 * (ipe300.Zx ?? 0), 6);
  });

  it('lets lateral-torsional buckling govern when it is lower', () => {
    const short = checkFlexure(0, A992, W14x90, 12).phiMn;
    const long = checkFlexure(0, A992, W14x90, 40 * 12).phiMn;
    expect(long).toBeLessThan(short);
  });

  it('uses Eq. F3-2 for a slender flange', () => {
    // Built-up style flange, bf/2tf = 30 > lambda_rf = 24.08; h/tw = (24 - 2 * 0.5)/0.5 = 46
    //   kc = 4 / sqrt(46) = 0.590, Mn = 0.9 * 29000 * 0.583 * Sx / 30^2
    const plate: Section = {
      id: 'P', name: 'Custom', shape: 'I',
      A: 30, Ix: 2000, Iy: 300, J: 1,
      Sx: 160, Zx: 175, ry: 3.2, d: 24, bf: 30, tf: 0.5, tw: 0.5,
    };
    const kc = 4 / Math.sqrt(46);
    const expected = 0.9 * (0.9 * 29000 * kc * 160) / 30 ** 2;
    expect(checkFlexure(0, A992, plate, 12).phiMn).toBeCloseTo(expected, 6);
  });

  it('does not apply flange local buckling to HSS', () => {
    const hss: Section = {
      id: 'H', name: 'HSS6x4x3/8', shape: 'HSS',
      A: 6.18, Ix: 26.3, Iy: 13.7, J: 30.2,
      Sx: 8.76, Zx: 10.9, ry: 1.49, d: 6, bf: 4, tf: 0.349, tw: 0.349,
    };
    expect(checkFlexure(0, A992, hss, 12).phiMn).toBeCloseTo(0.9 * 50 * 10.9, 6);
  });

  it('flags a noncompact web as indicative', () => {
    const deepWeb: Section = {
      id: 'D', name: 'Girder', shape: 'I',
      A: 40, Ix: 20000, Iy: 500, J: 5,
      Sx: 800, Zx: 900, ry: 3.5, d: 50, bf: 14, tf: 1, tw: 0.4,
    };
    const result = checkFlexure(100, A992, deepWeb, 12);
    expect(result.indicative?.reason).toBe(NONCOMPACT_WEB_REASON);
    expect(designSteelElement('G', 0, 0, 100, A992, deepWeb, 12).indicative?.reason).toBe(NONCOMPACT_WEB_REASON);
    expect(checkFlexure(100, A992, W14x90, 12).indicative).toBeUndefined();
  });

  it('finds which EN sections have noncompact flanges', () => {
    const noncompactAt = (E: number, Fy: number) =>
      EURO_SECTIONS
        .filter((s) => iShapeSlenderness(euroToSection(s), E, Fy)?.flange !== 'compact')
        .map((s) => s.name);
    const expected = ['HEA180', 'HEA200', 'HEA220', 'HEA240', 'HEA260', 'HEA280', 'HEA300', 'HEA320'];
    expect(noncompactAt(29000, 50)).toEqual(expected);
    expect(noncompactAt(200000, 345)).toEqual(expected);
    // No EN section has a slender flange or a noncompact web at these grades.
    for (const s of EURO_SECTIONS) {
      const sl = iShapeSlenderness(euroToSection(s), 29000, 50)!;
      expect(sl.flange).not.toBe('slender');
      expect(sl.web).toBe('compact');
    }
  });
});

describe('AISC 360 Chapter H — combined forces', () => {
  it('uses Eq. H1-1a when Pr/Pc >= 0.2', () => {
    // 0.5 + (8/9)(0.3 + 0.0) = 0.7667
    expect(checkCombined(0.5, 0.3, 0)).toBeCloseTo(0.5 + (8 / 9) * 0.3, 12);
  });

  it('uses Eq. H1-1b when Pr/Pc < 0.2', () => {
    // 0.1/2 + (0.5 + 0.0) = 0.55
    expect(checkCombined(0.1, 0.5, 0)).toBeCloseTo(0.55, 12);
  });

  it('switches equations exactly at Pr/Pc = 0.2', () => {
    expect(checkCombined(0.2, 0.3, 0)).toBeCloseTo(0.2 + (8 / 9) * 0.3, 12);
    expect(checkCombined(0.199999, 0.3, 0)).toBeCloseTo(0.199999 / 2 + 0.3, 6);
  });

  it('includes weak-axis bending', () => {
    expect(checkCombined(0.5, 0.2, 0.1)).toBeCloseTo(0.5 + (8 / 9) * 0.3, 12);
  });

  it('returns zero when nothing is applied', () => {
    expect(checkCombined(0, 0, 0)).toBe(0);
  });
});

describe('AISC 360 — element result', () => {
  it('is a code check, not indicative, for a compact rolled shape', () => {
    // Only a noncompact or slender web (F4/F5, not implemented) flags it.
    expect(designSteelElement('S1', 50, 0, 1200, A992, W12x26, 144).indicative).toBeUndefined();
    expect(designSteelElement('S2', 0, 50, 1200, A992, W12x26, 144).indicative).toBeUndefined();
  });
});

describe('AISC 360-16 F2 — lateral-torsional buckling', () => {
  // AISC Manual (15th ed.) Table 3-2, Fy = 50 ksi:
  //   W18x50: Lp = 5.83 ft, Lr = 16.9 ft, phi*Mrx = 233 kip-ft
  //   W12x26: Lp = 5.33 ft, Lr = 14.9 ft
  it.each([
    [W18x50, 5.83, 16.9],
    [W12x26, 5.33, 14.9],
  ])('matches the tabulated Lp and Lr', (section, lp, lr) => {
    const { Lp, Lr } = ltbProperties(section, 29000, 50, section.Sx!, section.d!);
    expect(Lp / 12).toBeCloseTo(lp, 1);
    expect(Math.abs(Lr / 12 - lr)).toBeLessThan(0.1);
  });

  it('gives phi*0.7*Fy*Sx = 233 kip-ft at Lr, from both sides', () => {
    const { Lr } = ltbProperties(W18x50, 29000, 50, 88.9, 17.99);
    expect(checkFlexure(0, A992, W18x50, Lr * 0.9999).phiMn / 12).toBeCloseTo(233.4, 0);
    // The elastic branch must meet the inelastic one there.
    expect(checkFlexure(0, A992, W18x50, Lr * 1.0001).phiMn / 12).toBeCloseTo(233.4, 0);
  });

  it('interpolates between Lp and Lr (Eq. F2-2)', () => {
    // Lb = 10 ft: Mn = 5050 - (5050 - 3111.5)(120 - 69.93)/(203.6 - 69.93)
    //           = 4323.9 kip-in, phi*Mn = 3891.5 kip-in = 324.3 kip-ft
    expect(checkFlexure(0, A992, W18x50, 120).phiMn / 12).toBeCloseTo(324.3, 0);
  });

  it('includes the torsion term beyond Lr (Eq. F2-4)', () => {
    // Lb = 20 ft, ho = 17.42, rts^2 = 40.1 * 17.42 / (2 * 88.9) = 3.929
    //   (Lb/rts)^2 = 57600 / 3.929 = 14661
    //   Jc/(Sx ho) = 1.24 / (88.9 * 17.42) = 8.007e-4
    //   Fcr = pi^2 * 29000 / 14661 * sqrt(1 + 0.078 * 8.007e-4 * 14661)
    //       = 19.52 * 1.384 = 27.02 ksi
    //   phi*Mn = 0.9 * 27.02 * 88.9 = 2162 kip-in = 180.2 kip-ft
    expect(checkFlexure(0, A992, W18x50, 240).phiMn / 12).toBeCloseTo(180.2, 0);
  });
});

describe('AISC 360-16 F6 — weak-axis flexure', () => {
  it('reaches phi*Fy*Zy for a compact flange', () => {
    // W12x26: Fy*Zy = 408.5 < 1.6*Fy*Sy = 438.4, phi*Mn = 367.7 kip-in
    expect(checkFlexureWeak(0, A992, W12x26).phiMn).toBeCloseTo(0.9 * 50 * 8.17, 6);
  });

  it('reduces the capacity of a noncompact flange (Eq. F6-2)', () => {
    // W14x90: lambda = 14.5/1.42 = 10.211, Mp = 50*75.6 = 3780,
    //   0.7*Fy*Sy = 35*49.9 = 1746.5
    //   Mn = 3780 - 2033.5*(10.211 - 9.152)/(24.083 - 9.152) = 3635.8
    const W14x90: Section = {
      id: 'W14x90', name: 'W14x90', shape: 'I',
      A: 26.5, Ix: 999, Iy: 362, J: 4.06, Sx: 143, Sy: 49.9, Zx: 157, Zy: 75.6,
      rx: 6.14, ry: 3.70, d: 14.0, bf: 14.5, tf: 0.710, tw: 0.440,
    };
    expect(checkFlexureWeak(0, A992, W14x90).phiMn).toBeCloseTo(0.9 * 3635.8, 0);
  });
});

describe('AISC 360-16 F7 — rectangular HSS', () => {
  const hss10x6 = librarySection('HSS10x6x3/8');
  const hss8x8 = librarySection('HSS8x8x1/2');

  it('gives phi*Fy*Zx for a compact tube, and Zy about the weak axis', () => {
    expect(checkFlexure(0, A992, hss10x6, 12).phiMn).toBeCloseTo(0.9 * 50 * 33.76, 6);
    expect(checkFlexureWeak(0, A992, hss10x6).phiMn).toBeCloseTo(0.9 * 50 * 23.71, 6);
  });

  it('has no lateral-torsional buckling for a square tube', () => {
    expect(checkFlexure(0, A992, hss8x8, 1200).phiMn).toBeCloseTo(0.9 * 50 * 37.47, 6);
  });

  it('applies Eq. F7-10 to a long rectangular tube', () => {
    // HSS10x6x3/8: sqrt(J*A) = sqrt(138.6*10.37) = 37.91, Mp = 50*33.76 = 1688
    //   Lp = 0.13*29000*2.439*37.91/1688 = 206.5 in
    //   Lr = 2*29000*2.439*37.91/(0.7*50*27.33) = 5606 in
    //   Lb = 480: Mn = 1688 - (1688 - 956.6)(480 - 206.5)/(5606 - 206.5) = 1651.0
    expect(checkFlexure(0, A992, hss10x6, 480).phiMn).toBeCloseTo(0.9 * 1651.0, 0);
  });

  it('reduces a noncompact flange (Eq. F7-2)', () => {
    // 8x8 with t = 0.25: b/t = (8 - 0.75)/0.25 = 29, between 1.12 sqrt(E/Fy)
    // = 26.97 and 1.40 sqrt(E/Fy) = 33.72. Mp = 1080, Fy*S = 925:
    //   Mn = 1080 - 155*(3.57*29/24.083 - 4.0) = 1033.7
    const thin: Section = { ...hss8x8, tf: 0.25, tw: 0.25, Zx: 21.6, Sx: 18.5 };
    expect(checkFlexure(0, A992, thin, 12).phiMn).toBeCloseTo(0.9 * 1033.7, 0);
  });
});

describe('AISC 360-16 F8 — round HSS and pipe', () => {
  // 10 in tube, t = 0.1875: D/t = 53.3, above 0.07 E/Fy = 40.6.
  //   Mn = (0.021*29000/53.33 + 50)*S = 61.42*S (Eq. F8-2), capped at Fy*Z
  it('applies Eq. F8-2 to a noncompact wall', () => {
    const pipe: Section = {
      id: 'P', name: 'P10', shape: 'pipe',
      A: 5.78, Ix: 69.6, Iy: 69.6, J: 139, Sx: 13.9, Zx: 18.05, d: 10, bf: 10, tw: 0.1875,
    };
    expect(checkFlexure(0, A992, pipe, 600).phiMn).toBeCloseTo(0.9 * 61.42 * 13.9, 0);
  });
});

describe('AISC 360-16 Chapter G — shear', () => {
  // AISC Manual (15th ed.) Table 3-2: phi_v*Vnx = 192 kips for W18x50 and
  // 84.2 kips for W12x26, both with phi_v = 1.00 (h/tw <= 2.24 sqrt(E/Fy)).
  it('matches the tabulated web shear strengths', () => {
    expect(checkShear(0, 0, A992, W18x50).phiVny).toBeCloseTo(192, 0);
    expect(checkShear(0, 0, A992, W12x26).phiVny).toBeCloseTo(84.2, 1);
  });

  it('uses both flanges about the weak axis (G6)', () => {
    // 0.9*0.6*50*2*6.49*0.38 = 133.2 kips, Cv2 = 1
    expect(checkShear(0, 0, A992, W12x26).phiVnz).toBeCloseTo(133.2, 1);
  });

  it('uses two webs of h = H - 3t for HSS (G4)', () => {
    // HSS10x6x3/8: h = 8.953, 0.9*0.6*50*2*8.953*0.349 = 168.7 kips
    expect(checkShear(0, 0, A992, librarySection('HSS10x6x3/8')).phiVny).toBeCloseTo(168.7, 1);
  });

  it('reduces a slender web (Eq. G2-4)', () => {
    // d = 50, tf = 1, tw = 0.4: h/tw = 120 > 1.10 sqrt(5.34 E/Fy) = 61.22,
    // Cv1 = 0.5102, phi = 0.9: 0.9*0.6*50*20*0.5102 = 275.5 kips
    const girder: Section = {
      id: 'D', name: 'G', shape: 'I', A: 40, Ix: 20000, Iy: 500, J: 5, d: 50, bf: 14, tf: 1, tw: 0.4,
    };
    expect(checkShear(0, 0, A992, girder).phiVny).toBeCloseTo(275.5, 0);
  });

  it('says so when the section has no shear area', () => {
    const bare: Section = { id: 'X', name: 'Custom', A: 5, Ix: 50, Iy: 10, J: 1 };
    expect(checkShear(10, 0, A992, bare).indicative?.reason).toBe(SHEAR_AREA_REASON);
    expect(checkShear(0, 0, A992, bare).indicative).toBeUndefined();
    expect(checkFlexure(10, A992, bare, 60).indicative?.reason).toBe(UNCLASSIFIED_SHAPE_REASON);
  });
});

describe('AISC 360 — library coverage', () => {
  it('checks every library section without an indicative flag', () => {
    const all = [...AISC_SECTIONS.map(aiscToSection), ...EURO_SECTIONS.map(euroToSection)];
    for (const s of all) {
      const r = designSteelElement('E', 0, 10, 100, A992, s, 120, { momentY: 10, shearY: 5, shearZ: 5 });
      expect(r.indicative, s.name).toBeUndefined();
      expect(Number.isFinite(r.ratio) && r.ratio > 0, s.name).toBe(true);
    }
  });
});
