import type { ImageSourcePropType } from 'react-native';

/**
 * Stock portraits for the sample (`demo-`) attendees and speakers (T496).
 *
 * The owner asked for real-looking faces in the demo, because the point of an
 * avatar is recognising someone and a demo full of drawings does not show
 * that. Every photo is under the Unsplash or Pexels licence, was downloaded
 * once, cropped to 256 px and bundled; none is fetched at run time. Sources,
 * photographers and licences are in `app/assets/sample-people/CREDITS.md`.
 * The names are invented and have nothing to do with the people pictured.
 *
 * Only `demo-` ids are in this table and `resolveAvatar` only looks here for a
 * `demo-` id, so a real person from Firestore can never be shown a stock face.
 * Metro needs each `require` as a literal, hence the table.
 */
export const SAMPLE_PHOTOS: Record<string, ImageSourcePropType> = {
  'demo-u-01': require('@/assets/sample-people/demo-u-01.jpg'),
  'demo-u-02': require('@/assets/sample-people/demo-u-02.jpg'),
  'demo-u-03': require('@/assets/sample-people/demo-u-03.jpg'),
  'demo-u-04': require('@/assets/sample-people/demo-u-04.jpg'),
  'demo-u-05': require('@/assets/sample-people/demo-u-05.jpg'),
  'demo-u-06': require('@/assets/sample-people/demo-u-06.jpg'),
  'demo-u-07': require('@/assets/sample-people/demo-u-07.jpg'),
  'demo-u-08': require('@/assets/sample-people/demo-u-08.jpg'),
  'demo-u-09': require('@/assets/sample-people/demo-u-09.jpg'),
  'demo-u-10': require('@/assets/sample-people/demo-u-10.jpg'),
  'demo-u-11': require('@/assets/sample-people/demo-u-11.jpg'),
  'demo-u-12': require('@/assets/sample-people/demo-u-12.jpg'),
  'demo-u-13': require('@/assets/sample-people/demo-u-13.jpg'),
  'demo-u-14': require('@/assets/sample-people/demo-u-14.jpg'),
  'demo-u-15': require('@/assets/sample-people/demo-u-15.jpg'),
  'demo-u-16': require('@/assets/sample-people/demo-u-16.jpg'),
  'demo-u-17': require('@/assets/sample-people/demo-u-17.jpg'),
  'demo-u-18': require('@/assets/sample-people/demo-u-18.jpg'),
  'demo-u-19': require('@/assets/sample-people/demo-u-19.jpg'),
  'demo-u-20': require('@/assets/sample-people/demo-u-20.jpg'),
  'demo-u-21': require('@/assets/sample-people/demo-u-21.jpg'),
  'demo-u-22': require('@/assets/sample-people/demo-u-22.jpg'),
  'demo-u-23': require('@/assets/sample-people/demo-u-23.jpg'),
  'demo-u-24': require('@/assets/sample-people/demo-u-24.jpg'),
  'demo-u-25': require('@/assets/sample-people/demo-u-25.jpg'),
  'demo-u-26': require('@/assets/sample-people/demo-u-26.jpg'),
  'demo-sp-01': require('@/assets/sample-people/demo-sp-01.jpg'),
  'demo-sp-02': require('@/assets/sample-people/demo-sp-02.jpg'),
  'demo-sp-03': require('@/assets/sample-people/demo-sp-03.jpg'),
  'demo-sp-04': require('@/assets/sample-people/demo-sp-04.jpg'),
  'demo-sp-05': require('@/assets/sample-people/demo-sp-05.jpg'),
  'demo-sp-06': require('@/assets/sample-people/demo-sp-06.jpg'),
  'demo-sp-07': require('@/assets/sample-people/demo-sp-07.jpg'),
  'demo-sp-08': require('@/assets/sample-people/demo-sp-08.jpg'),
  'demo-sp-09': require('@/assets/sample-people/demo-sp-09.jpg'),
  'demo-sp-10': require('@/assets/sample-people/demo-sp-10.jpg'),
  'demo-sp-11': require('@/assets/sample-people/demo-sp-11.jpg'),
  'demo-sp-12': require('@/assets/sample-people/demo-sp-12.jpg'),
  'demo-sp-13': require('@/assets/sample-people/demo-sp-13.jpg'),
  'demo-sp-14': require('@/assets/sample-people/demo-sp-14.jpg'),
  'demo-sp-15': require('@/assets/sample-people/demo-sp-15.jpg'),
  'demo-sp-16': require('@/assets/sample-people/demo-sp-16.jpg'),
  'demo-sp-17': require('@/assets/sample-people/demo-sp-17.jpg'),
  'demo-sp-18': require('@/assets/sample-people/demo-sp-18.jpg'),
  'demo-sp-19': require('@/assets/sample-people/demo-sp-19.jpg'),
  'demo-sp-20': require('@/assets/sample-people/demo-sp-20.jpg'),
  'demo-sp-21': require('@/assets/sample-people/demo-sp-21.jpg'),
  'demo-sp-22': require('@/assets/sample-people/demo-sp-22.jpg'),
  'demo-sp-23': require('@/assets/sample-people/demo-sp-23.jpg'),
  'demo-sp-24': require('@/assets/sample-people/demo-sp-24.jpg'),
};

export function hasSamplePhoto(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(SAMPLE_PHOTOS, id);
}

export function samplePhoto(id: string): ImageSourcePropType | undefined {
  return hasSamplePhoto(id) ? SAMPLE_PHOTOS[id] : undefined;
}
