import { COLLECTIONS, EVENT_ID, SETTINGS_KEYS } from '@kgc/shared';

import type { DemoWrite } from './rekey.js';

/**
 * The Demo Conference's Home › Documents, Pages, Surveys and the emergency
 * card (T550). Before this the demo had one document and the other three Home
 * tiles opened "Not inputted yet" or "No emergency plan published".
 *
 * Written in the dashboard's shapes: `documents` (Content › Documents),
 * `pages` (Branding Center › Customize Resources), `surveys` (Engagement ›
 * Surveys) and `settings/logistics` (Logistics Management). Invented, except
 * 911, which is the right number at the venue. The on-site phone is a 555
 * number, which is reserved for fiction.
 */

export const DEMO_DOCUMENTS: { id: string; title: string; description: string; url: string; kind: 'pdf' | 'link' | 'slides' | 'video'; sessionId?: string }[] = [
  {
    id: 'dx-doc-1',
    title: 'Code of conduct',
    description: 'What we expect of everyone, and how to report a problem.',
    url: 'https://www.knowledgegraph.tech/code-of-conduct',
    kind: 'link',
  },
  {
    id: 'dx-doc-2',
    title: 'Workshop setup: GraphRAG in two hours',
    description: 'What to install before the hands-on workshop, and the sample data.',
    url: 'https://www.knowledgegraph.tech/learn',
    kind: 'link',
    sessionId: 'dx-s-205',
  },
  {
    id: 'dx-doc-3',
    title: 'Slides: Measuring when structure helps a model',
    description: 'The opening keynote, as presented.',
    url: 'https://www.knowledgegraph.tech/learn',
    kind: 'slides',
    sessionId: 'dx-s-202',
  },
];

const VENUE_GUIDE = [
  '## Getting in',
  'The entrance is on West 40th Street, across from the park. Registration is in the lobby from 8 AM each day. Bring the QR code from Me › Show my badge.',
  '## Rooms',
  '- **Main Stage**: keynotes and the busiest talks',
  '- **Bryant Room** and **Sixth Avenue Room**: the two talk tracks',
  '- **Library Room**: panels',
  '- **Workshop Studio**: hands-on sessions, bring a laptop',
  '- **Expo Hall**: booths, breakfast, lunch and the evening meetup',
  'Open the venue map from Home to find a room or a booth.',
  '## Wi-Fi',
  'Network **Demo-Conference**, password **graphs2026**. The quiet room on the east side has no Wi-Fi on purpose.',
  '## Food',
  'Breakfast and lunch are in the Expo Hall. Vegetarian, vegan and gluten-free options are labelled. Tell the registration desk about any allergy.',
].join('\n\n');

const FAQ = [
  '## Will the talks be recorded?',
  'Yes. Talks in the four main rooms stream live in the app and the recording appears on the session page soon after the talk ends. Open Watch from Home to see what is on now.',
  '## Can I change sessions after the talk has started?',
  'Yes, nothing needs booking except the workshops. Add sessions to My schedule to get the right one on your Lock Screen.',
  '## How do I meet people?',
  'Browse People, tap someone and say hello. The Community tab has topics for meetups, jobs and shared rides.',
  '## Where do I ask a question during a talk?',
  'Open the session and use the Q&A tab. Questions are upvoted by the room and the moderator picks from the top.',
].join('\n\n');

export const DEMO_PAGES = [
  { id: 'dx-page-venue', slug: 'venue-guide', title: 'Venue guide', summary: 'Getting in, rooms, Wi-Fi and food.', body: VENUE_GUIDE, order: 0 },
  { id: 'dx-page-faq', slug: 'faq', title: 'Questions people ask', summary: 'Recordings, schedules, meeting people and Q&A.', body: FAQ, order: 1 },
];

export const DEMO_SURVEYS = [
  {
    id: 'dx-survey-event',
    title: 'How is the conference going?',
    description: 'Two minutes. We read every answer before tomorrow morning.',
    questions: [
      { id: 'q1', prompt: 'How would you rate the conference so far?', kind: 'rating' as const, required: true },
      { id: 'q2', prompt: 'Which track have you spent the most time in?', kind: 'single' as const, required: false,
        options: ['Knowledge Graphs', 'GenAI and RAG', 'Ontologies and Semantics', 'Data Engineering', 'Graph Analytics', 'Industry Stories'] },
      { id: 'q3', prompt: 'What brought you here?', kind: 'multi' as const, required: false,
        options: ['The talks', 'The workshops', 'Meeting people', 'The sponsors', 'Hiring'] },
      { id: 'q4', prompt: 'One thing we should change for tomorrow', kind: 'text' as const, required: false },
    ],
  },
  {
    id: 'dx-survey-keynote',
    title: 'Keynote feedback',
    description: 'About "Measuring when structure helps a model".',
    sessionId: 'dx-s-202',
    questions: [
      { id: 'q1', prompt: 'How useful was the keynote?', kind: 'rating' as const, required: true },
      { id: 'q2', prompt: 'Would you like the benchmark published?', kind: 'single' as const, required: false, options: ['Yes', 'No', 'Not sure'] },
      { id: 'q3', prompt: 'Anything else for the speaker?', kind: 'text' as const, required: false },
    ],
  },
];

export const DEMO_LOGISTICS = {
  emergencyNumber: '911',
  venueSecurity: 'Venue security desk in the lobby, ext. 100 from any house phone',
  medicalPoint: 'First aid room next to registration, staffed 8 AM to 8 PM',
  assemblyPoint: 'Bryant Park, by the fountain on the 40th Street side',
  onSiteLead: 'Demo Conference operations desk',
  onSiteLeadPhone: '(212) 555-0147',
  incidentProcedure:
    'Call 911 first in any emergency. Then tell a staff member in a red lanyard or the registration desk. ' +
    'To report a code of conduct problem, use the form in the code of conduct or find the operations desk.',
  planReady: true,
};

/** Every write above, for `buildDemoPlan`. */
export function contentWrites(now: Date): DemoWrite[] {
  const stamp = { eventId: EVENT_ID, createdAt: now, updatedAt: now };
  const out: DemoWrite[] = [];
  DEMO_DOCUMENTS.forEach((d, order) => {
    const { id, sessionId, ...rest } = d;
    out.push({
      path: `${COLLECTIONS.documents}/${id}`,
      data: { ...stamp, ...rest, ...(sessionId ? { sessionId } : {}), visibleToTicketTypes: [], status: 'published', order },
    });
  });
  for (const p of DEMO_PAGES) {
    const { id, ...rest } = p;
    out.push({ path: `${COLLECTIONS.pages}/${id}`, data: { ...stamp, ...rest, published: true } });
  }
  for (const s of DEMO_SURVEYS) {
    const { id, ...rest } = s;
    // Not a merge write; responses (a subcollection) survive a reseed.
    out.push({ path: `${COLLECTIONS.surveys}/${id}`, data: { ...stamp, ...rest, status: 'published', responseCount: 0 } });
  }
  out.push({
    path: `${COLLECTIONS.settings}/${SETTINGS_KEYS.logistics}`,
    data: { ...stamp, key: SETTINGS_KEYS.logistics, values: DEMO_LOGISTICS },
  });
  return out;
}
