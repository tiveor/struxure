import { describe, it, expect } from 'vitest';
import { AISC_SECTIONS, searchSections, filterSectionsByType, aiscToSection } from '../aisc-sections';

describe('AISC sections database', () => {
  it('should contain W-shapes', () => {
    const wShapes = AISC_SECTIONS.filter((s) => s.type === 'W');
    expect(wShapes.length).toBeGreaterThan(70);
  });

  it('should contain HSS sections', () => {
    const hss = AISC_SECTIONS.filter((s) => s.type === 'HSS');
    expect(hss.length).toBeGreaterThan(5);
  });

  it('should have no duplicate names', () => {
    const names = AISC_SECTIONS.map((s) => s.name);
    const unique = new Set(names);
    expect(unique.size).toBe(names.length);
  });

  it('all sections should have positive area', () => {
    AISC_SECTIONS.forEach((s) => {
      expect(s.A).toBeGreaterThan(0);
    });
  });

  it('all sections should have positive moment of inertia', () => {
    AISC_SECTIONS.forEach((s) => {
      expect(s.Ix).toBeGreaterThan(0);
      expect(s.Iy).toBeGreaterThan(0);
    });
  });

  it('all sections should have positive weight', () => {
    AISC_SECTIONS.forEach((s) => {
      expect(s.weight).toBeGreaterThan(0);
    });
  });
});

describe('known section values', () => {
  it('W14x22 should match AISC Manual values', () => {
    const w14x22 = AISC_SECTIONS.find((s) => s.name === 'W14x22');
    expect(w14x22).toBeDefined();
    expect(w14x22!.A).toBeCloseTo(6.49, 1);
    expect(w14x22!.d).toBeCloseTo(13.7, 0);
    expect(w14x22!.Ix).toBeCloseTo(199, 0);
    expect(w14x22!.weight).toBeCloseTo(22, 0);
  });

  it('W12x26 should match AISC Manual values', () => {
    const w12x26 = AISC_SECTIONS.find((s) => s.name === 'W12x26');
    expect(w12x26).toBeDefined();
    expect(w12x26!.A).toBeCloseTo(7.65, 1);
    expect(w12x26!.Ix).toBeCloseTo(204, 0);
  });

  it('W21x44 should match AISC Manual values', () => {
    const w21x44 = AISC_SECTIONS.find((s) => s.name === 'W21x44');
    expect(w21x44).toBeDefined();
    expect(w21x44!.d).toBeCloseTo(20.7, 0);
  });

  it('W8x31 should match AISC Manual values', () => {
    const w8x31 = AISC_SECTIONS.find((s) => s.name === 'W8x31');
    expect(w8x31).toBeDefined();
    expect(w8x31!.A).toBeCloseTo(9.13, 1);
    expect(w8x31!.d).toBeCloseTo(8.0, 0);
  });
});

describe('geometric consistency', () => {
  it('Ix should always be >= Iy for W-shapes', () => {
    const wShapes = AISC_SECTIONS.filter((s) => s.type === 'W');
    wShapes.forEach((s) => {
      expect(s.Ix).toBeGreaterThanOrEqual(s.Iy);
    });
  });

  it('Zx should always be >= Sx for W-shapes', () => {
    const wShapes = AISC_SECTIONS.filter((s) => s.type === 'W');
    wShapes.forEach((s) => {
      expect(s.Zx).toBeGreaterThanOrEqual(s.Sx * 0.99);
    });
  });

  it('weight should correlate with area (within 15%)', () => {
    const wShapes = AISC_SECTIONS.filter((s) => s.type === 'W');
    wShapes.forEach((s) => {
      const estimatedWeight = s.A * 3.4;
      const error = Math.abs(estimatedWeight - s.weight) / s.weight;
      expect(error).toBeLessThan(0.15);
    });
  });
});

describe('searchSections', () => {
  it('should find sections by prefix', () => {
    const results = searchSections('W14');
    expect(results.every((s) => s.name.includes('W14'))).toBe(true);
    expect(results.length).toBeGreaterThan(5);
  });

  it('should be case-insensitive', () => {
    const results = searchSections('w12x26');
    expect(results.some((s) => s.name === 'W12x26')).toBe(true);
  });

  it('should return all sections for empty query', () => {
    const results = searchSections('');
    expect(results.length).toBe(AISC_SECTIONS.length);
  });

  it('should return empty for non-existent section', () => {
    const results = searchSections('ZZZZZ');
    expect(results).toHaveLength(0);
  });
});

describe('filterSectionsByType', () => {
  it('should filter W-shapes only', () => {
    const wShapes = filterSectionsByType('W');
    expect(wShapes.every((s) => s.type === 'W')).toBe(true);
  });

  it('should filter HSS only', () => {
    const hss = filterSectionsByType('HSS');
    expect(hss.every((s) => s.type === 'HSS')).toBe(true);
    expect(hss.length).toBeGreaterThan(0);
  });
});

describe('aiscToSection', () => {
  it('should convert AISC section to app Section format', () => {
    const aisc = AISC_SECTIONS.find((s) => s.name === 'W12x26')!;
    const section = aiscToSection(aisc);

    expect(section.id).toBe('W12x26');
    expect(section.name).toBe('W12x26');
    expect(section.A).toBe(aisc.A);
    expect(section.Ix).toBe(aisc.Ix);
    expect(section.Iy).toBe(aisc.Iy);
    expect(section.d).toBe(aisc.d);
    expect(section.bf).toBe(aisc.bf);
    expect(section.tf).toBe(aisc.tf);
    expect(section.tw).toBe(aisc.tw);
    expect(section.shape).toBe('I');
    expect(section).not.toHaveProperty('b');
  });

  it('marks HSS as HSS and gives them b and h', () => {
    const aisc = AISC_SECTIONS.find((s) => s.name === 'HSS6x4x3/8')!;
    const section = aiscToSection(aisc);
    expect(section.shape).toBe('HSS');
    expect(section.b).toBe(4);
    expect(section.h).toBe(6);
    expect(section.tw).toBe(0.349);
  });
});

describe('properties agree with the dimensions of the section', () => {
  // Independent of the table: three rectangles, without the root fillets. The
  // fillets make the real A, I and Z slightly larger, never smaller, so a
  // tabulated value outside these bounds is a transcription error. W40x297
  // and W21x68 had one each.
  it.each(AISC_SECTIONS.filter((s) => s.type === 'W').map((s) => [s.name, s] as const))('%s', (_, s) => {
    const { d, bf, tf, tw } = s;
    const h = d - 2 * tf;
    const plates = {
      A: 2 * bf * tf + h * tw,
      Ix: (bf * d ** 3 - (bf - tw) * h ** 3) / 12,
      Iy: (2 * tf * bf ** 3 + h * tw ** 3) / 12,
      Zx: bf * tf * (d - tf) + (tw * h * h) / 4,
      Zy: (bf * bf * tf) / 2 + (h * tw * tw) / 4,
    };
    for (const key of ['A', 'Ix', 'Iy', 'Zx', 'Zy'] as const) {
      expect(s[key] / plates[key], key).toBeGreaterThan(0.975);
      expect(s[key] / plates[key], key).toBeLessThan(1.075);
    }
    expect(s.Sx / (s.Ix / (d / 2))).toBeCloseTo(1, 1);
    expect(s.Sy / (s.Iy / (bf / 2))).toBeCloseTo(1, 1);
    expect(s.rx / Math.sqrt(s.Ix / s.A)).toBeCloseTo(1, 1);
    expect(s.ry / Math.sqrt(s.Iy / s.A)).toBeCloseTo(1, 1);
  });

  // AISC Manual Table 1-12, square HSS.
  it.each([
    ['HSS12x12x1/2', { A: 20.9, Ix: 457, Sx: 76.2, Zx: 89.6, J: 728 }],
    ['HSS8x8x1/2', { A: 13.5, Ix: 125, Sx: 31.2, Zx: 37.5, J: 204 }],
    ['HSS6x6x3/8', { A: 7.58, Ix: 39.5, Sx: 13.2, Zx: 15.8, J: 64.6 }],
    ['HSS4x4x1/4', { A: 3.37, Ix: 7.80, Sx: 3.90, Zx: 4.69, J: 12.8 }],
  ])('%s matches the Manual to within 1%%', (name, expected) => {
    const s = AISC_SECTIONS.find((x) => x.name === name)!;
    for (const [key, value] of Object.entries(expected)) {
      expect(Math.abs(s[key as 'A'] / value - 1), key).toBeLessThan(0.01);
    }
  });
});
