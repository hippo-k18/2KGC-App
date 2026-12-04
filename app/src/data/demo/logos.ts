import type { ImageSourcePropType } from 'react-native';

/**
 * Bundled logos for the sample sponsors and exhibitors, keyed by fixture id.
 *
 * Every mark is abstract and drawn by `app/scripts/make-demo-logos.py`, so none
 * of them can be mistaken for a real company's. Metro needs each `require` as a
 * literal, which is why this is a table rather than a template string.
 */
export const DEMO_LOGOS: Record<string, ImageSourcePropType> = {
  'demo-exh-copperleaf': require('@/assets/images/demo-logos/demo-exh-copperleaf.png'),
  'demo-exh-fernway': require('@/assets/images/demo-logos/demo-exh-fernway.png'),
  'demo-exh-hollowell': require('@/assets/images/demo-logos/demo-exh-hollowell.png'),
  'demo-exh-northbank': require('@/assets/images/demo-logos/demo-exh-northbank.png'),
  'demo-exh-ostinato': require('@/assets/images/demo-logos/demo-exh-ostinato.png'),
  'demo-exh-pinecrest': require('@/assets/images/demo-logos/demo-exh-pinecrest.png'),
  'demo-exh-tidewater': require('@/assets/images/demo-logos/demo-exh-tidewater.png'),
  'demo-spn-brightquarry': require('@/assets/images/demo-logos/demo-spn-brightquarry.png'),
  'demo-spn-graphwell': require('@/assets/images/demo-logos/demo-spn-graphwell.png'),
  'demo-spn-halcyon': require('@/assets/images/demo-logos/demo-spn-halcyon.png'),
  'demo-spn-kestrel': require('@/assets/images/demo-logos/demo-spn-kestrel.png'),
  'demo-spn-lattice': require('@/assets/images/demo-logos/demo-spn-lattice.png'),
  'demo-spn-meridian': require('@/assets/images/demo-logos/demo-spn-meridian.png'),
  'demo-spn-orchard': require('@/assets/images/demo-logos/demo-spn-orchard.png'),
  'demo-spn-quillmesh': require('@/assets/images/demo-logos/demo-spn-quillmesh.png'),
  'demo-spn-saltmarsh': require('@/assets/images/demo-logos/demo-spn-saltmarsh.png'),
  'demo-spn-tessellate': require('@/assets/images/demo-logos/demo-spn-tessellate.png'),
  'demo-spn-vellum': require('@/assets/images/demo-logos/demo-spn-vellum.png'),
};

/** The bundled logo for a fixture id, or undefined for anything else. */
export function demoLogo(id: string | undefined): ImageSourcePropType | undefined {
  return id ? DEMO_LOGOS[id] : undefined;
}
