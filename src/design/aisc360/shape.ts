import type { Section, SectionShape } from '../../core/types';

/**
 * Shape family used to pick the design rules. Sections saved before `shape`
 * existed fall back to the name prefix; anything else is unknown.
 */
export function steelShape(section: Section): SectionShape | undefined {
  if (section.shape) return section.shape;
  if (/^W\d/i.test(section.name)) return 'I';
  if (/^HSS\d/i.test(section.name)) return 'HSS';
  return undefined;
}

/** Overall depth, width and design wall thickness of a rectangular HSS. */
export interface HssDimensions {
  H: number;
  B: number;
  t: number;
}

/** Rectangular HSS dimensions, or null when any is missing. */
export function hssDimensions(section: Section): HssDimensions | null {
  const H = section.d ?? section.h;
  const B = section.bf ?? section.b;
  const t = section.tw ?? section.tf;
  return H && B && t ? { H, B, t } : null;
}
