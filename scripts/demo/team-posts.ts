/**
 * Community posts, replies and reactions by the KGC team in the Demo
 * Conference (T522). EDIT HERE.
 *
 * Authors and reactors are a team key from `team.ts` ('hartigan', 'min', ...)
 * or a sample person's id ('dx-u-05' attendee, 'dx-sp-24' speaker). Times are
 * hours before the seed runs, so the board always reads as this week. Keep
 * every post at least an hour old: the alive runner ignores seeded `dx-` ids
 * anyway, but an old timestamp keeps the order natural.
 *
 * Reactions use the app's emoji list (`COMMUNITY_REACTIONS` in
 * `@kgc/shared` community.ts).
 */

export interface TeamReplySpec {
  author: string;
  body: string;
  hoursAgo: number;
  /** Index of the earlier reply in the same post this one answers. */
  parent?: number;
  reactions?: [string, string][];
}

export interface TeamPostSpec {
  /** Document id. Must start with `dx-`. */
  id: string;
  author: string;
  /**
   * The topic as the author typed it, or none (T541). The Demo Conference's
   * topics are whatever these and the sample posts add up to; nobody curates
   * a list.
   */
  topic?: string;
  title: string;
  body: string;
  hoursAgo: number;
  reactions: [string, string][];
  replies: TeamReplySpec[];
}

export const TEAM_POSTS: TeamPostSpec[] = [
  // Hartigan
  {
    id: 'dx-team-hartigan-1',
    author: 'hartigan',
    topic: 'Introductions',
    title: 'Welcome to the Demo Conference',
    body:
      'This is a practice run of the KGC app. Everything works the way it will at the real event: ' +
      'build your agenda, post here, message people, ask questions in Q&A and vote in polls. ' +
      'Say hello below and tell us what you work on.',
    hoursAgo: 40,
    reactions: [
      ['francois', '👋'], ['min', '🎉'], ['chase', '👋'], ['dx-u-05', '👋'], ['dx-u-10', '❤️'],
      ['dx-u-14', '🎉'], ['dx-sp-19', '👋'], ['dx-u-22', '👍'],
    ],
    replies: [
      { author: 'dx-u-05', body: 'Hello from Meridian Loop! Mostly here for the search and RAG talks.', hoursAgo: 39 },
      { author: 'dx-u-12', body: 'Staff engineer at Lattice & Lark. Looking forward to the query engine keynote.', hoursAgo: 37 },
      { author: 'thomas', body: 'Welcome both. The breakfast table for first timers is open every morning at 8.', hoursAgo: 36, parent: 0 },
      { author: 'dx-u-21', body: 'Research lead at Brightquarry. Happy to talk about evaluation with anyone.', hoursAgo: 20, reactions: [['dx-sp-24', '👏']] },
    ],
  },
  {
    id: 'dx-team-hartigan-2',
    author: 'hartigan',
    title: 'What should we add to the app before KGC 2027?',
    body:
      'If something feels missing or clumsy, reply here or send feedback from any screen. ' +
      'We read all of it.',
    hoursAgo: 9,
    reactions: [['hippolyte', '👍'], ['dx-u-04', '🤔'], ['dx-u-19', '👍']],
    replies: [
      { author: 'dx-u-19', body: 'A way to see which of my contacts saved the same session would be great.', hoursAgo: 8 },
      { author: 'dx-u-09', body: 'Room capacity on the session page, so I know when to arrive early.', hoursAgo: 6 },
      { author: 'hartigan', body: 'Both noted, thank you.', hoursAgo: 5, parent: 1, reactions: [['dx-u-09', '🙏']] },
    ],
  },
  // François
  {
    id: 'dx-team-francois-1',
    author: 'francois',
    title: 'Call for questions: this morning\'s keynote',
    body:
      'Ayesha Qureshi opens today with when structure helps a model, and when it does not. ' +
      'Post your questions in the session\'s Q&A and upvote the ones you want answered.',
    hoursAgo: 14,
    reactions: [['dx-sp-24', '🙌'], ['dx-u-08', '👍'], ['dx-u-21', '👀'], ['min', '👍']],
    replies: [
      { author: 'dx-u-08', body: 'Already asked mine. Curious whether the results hold for smaller models.', hoursAgo: 12 },
    ],
  },
  {
    id: 'dx-team-francois-2',
    author: 'francois',
    topic: 'Talks and sessions',
    title: 'Three sessions I am looking forward to',
    body:
      'Contracts as graphs this morning, provenance you can query after lunch, and the governance panel at 3 PM. ' +
      'Which ones are on your list?',
    hoursAgo: 26,
    reactions: [['dx-u-17', '👍'], ['dx-u-24', '❤️'], ['dx-u-15', '👍']],
    replies: [
      { author: 'dx-u-17', body: 'The governance panel, no question. We fight about access rules every week.', hoursAgo: 25 },
      { author: 'dx-u-15', body: 'Open city data for me. Our library is linking its catalogue to city records.', hoursAgo: 23 },
      { author: 'francois', body: 'Ingrid\'s talk should be a good fit for that.', hoursAgo: 22, parent: 1 },
    ],
  },
  // Hippolyte
  {
    id: 'dx-team-hippolyte-1',
    author: 'hippolyte',
    topic: 'Meetups',
    title: 'Graph community meetup tonight',
    body:
      'Join us in the Expo Hall from 6 PM. Bring a question you are stuck on. ' +
      'Someone in the room has probably solved it.',
    hoursAgo: 4,
    reactions: [['dx-u-06', '🎉'], ['dx-u-20', '🙌'], ['dx-u-26', '👍'], ['chase', '🎉'], ['poyao', '👍']],
    replies: [
      { author: 'dx-u-20', body: 'Will there be food? Asking for the whole platform team.', hoursAgo: 3 },
      { author: 'hippolyte', body: 'Yes, snacks and drinks.', hoursAgo: 3, parent: 0, reactions: [['dx-u-20', '🔥']] },
    ],
  },
  {
    id: 'dx-team-hippolyte-2',
    author: 'hippolyte',
    topic: 'Talks and sessions',
    title: 'How do you plan your day?',
    body:
      'Do you build your agenda the night before or decide on the day? ' +
      'We are tuning the agenda screen and want to hear both.',
    hoursAgo: 30,
    reactions: [['dx-u-03', '🤔'], ['dx-u-11', '👍']],
    replies: [
      { author: 'dx-u-11', body: 'Night before, then I change half of it at breakfast.', hoursAgo: 29, reactions: [['hippolyte', '😂'], ['dx-u-03', '💯']] },
      { author: 'dx-u-03', body: 'On the day. I follow whoever I met at the last coffee break.', hoursAgo: 28 },
    ],
  },
  // Thomas
  {
    id: 'dx-team-thomas-1',
    author: 'thomas',
    topic: 'meetups',
    title: 'Breakfast table for first timers',
    body:
      'Breakfast is at 8 AM in the Expo Hall. I hold a table near the coffee for anyone at their first KGC. ' +
      'Come and meet a few people before the keynote.',
    hoursAgo: 28,
    reactions: [['dx-u-10', '🙏'], ['dx-u-13', '👍'], ['dx-u-02', '👋']],
    replies: [
      { author: 'dx-u-10', body: 'See you there tomorrow.', hoursAgo: 27 },
    ],
  },
  {
    id: 'dx-team-thomas-2',
    author: 'thomas',
    title: 'Quiet room is open all day',
    body:
      'If you need a break or a call, the quiet room next to the Library Room is open all day. ' +
      'Please keep it free of phone calls on speaker.',
    hoursAgo: 18,
    reactions: [['dx-u-23', '🙏'], ['dx-u-07', '👍']],
    replies: [],
  },
  // Poyao
  {
    id: 'dx-team-poyao-1',
    author: 'poyao',
    topic: 'Meetups',
    title: 'Sponsor booth tour at 12:30',
    body:
      'I am walking a small group around the Expo Hall after lunch: Quillmesh, Lattice & Lark, ' +
      'Orchard Semantics and Tessellate Labs, ten minutes each. Reply if you want to join.',
    hoursAgo: 6,
    reactions: [['dx-u-01', '👍'], ['dx-u-14', '🙌'], ['dx-u-16', '👍'], ['hartigan', '🎉']],
    replies: [
      { author: 'dx-u-14', body: 'Count me in.', hoursAgo: 5 },
      { author: 'dx-u-01', body: 'Me too. Is the Tessellate fraud puzzle part of the tour?', hoursAgo: 5 },
      { author: 'poyao', body: 'It is. Bring a pen.', hoursAgo: 4, parent: 1, reactions: [['dx-u-01', '😂']] },
    ],
  },
  {
    id: 'dx-team-poyao-2',
    author: 'poyao',
    title: 'What should sponsors bring to their booths?',
    body:
      'Sponsors ask us what attendees want to see. Live demos, office hours, short talks? ' +
      'Tell me and I will pass it on.',
    hoursAgo: 22,
    reactions: [['dx-u-22', '👍'], ['dx-u-25', '🤔']],
    replies: [
      { author: 'dx-u-25', body: 'Office hours with an engineer, not a sales pitch.', hoursAgo: 21, reactions: [['dx-u-22', '💯'], ['poyao', '👍']] },
    ],
  },
  // Chase
  {
    id: 'dx-team-chase-1',
    author: 'chase',
    topic: 'introductions',
    title: 'Hello from TalkValue',
    body:
      'We are working with the KGC team on partnerships. If you are thinking about speaking or ' +
      'sponsoring next year, send me a message.',
    hoursAgo: 33,
    reactions: [['min', '👋'], ['dx-u-18', '👋'], ['dx-sp-07', '👍']],
    replies: [
      { author: 'dx-u-18', body: 'Will do. We publish graph books and would love a table next year.', hoursAgo: 31 },
    ],
  },
  {
    id: 'dx-team-chase-2',
    author: 'chase',
    topic: 'Meetups',
    title: 'Coffee at the Expo Hall, 3 PM',
    body: 'I will be at the coffee bar in the Expo Hall at 3 PM today. Happy to talk about anything graph related.',
    hoursAgo: 2,
    reactions: [['dx-u-09', '👍'], ['dx-u-12', '👍']],
    replies: [],
  },
  // Min
  {
    id: 'dx-team-min-1',
    author: 'min',
    topic: 'Talks and sessions',
    title: 'Talk ideas for next year?',
    body:
      'If you have a talk idea for next year, reply with a one line summary. ' +
      'I am collecting ideas for the program team.',
    hoursAgo: 16,
    reactions: [['francois', '👍'], ['dx-u-07', '🙌'], ['dx-u-26', '👍']],
    replies: [
      { author: 'dx-u-07', body: 'Reusing ontologies across three business units, and what we had to give up.', hoursAgo: 15 },
      { author: 'dx-u-26', body: 'Graph algorithms that actually changed a business decision.', hoursAgo: 13 },
      { author: 'min', body: 'Both great. Noted.', hoursAgo: 12, parent: 0, reactions: [['dx-u-07', '🙏']] },
    ],
  },
  {
    id: 'dx-team-min-2',
    author: 'min',
    topic: 'talks and sessions',
    title: 'Best talk so far?',
    body: 'Halfway through the week. Which talk changed how you think about your own graph?',
    hoursAgo: 3,
    reactions: [['chase', '👀'], ['dx-u-04', '🤔']],
    replies: [
      { author: 'dx-u-04', body: 'GraphRAG in production. Honest about what broke, which is rare.', hoursAgo: 2 },
    ],
  },
];

/** Team replies and reactions on the sample (fixture) posts, so the two mix. */
export const TEAM_ON_FIXTURE_POSTS: {
  /** A fixture post id, already re-keyed (`dx-post-NN`). */
  postId: string;
  replies: TeamReplySpec[];
  reactions: [string, string][];
}[] = [
  {
    postId: 'dx-post-01',
    replies: [{ author: 'hartigan', body: 'Welcome, everyone. Glad you are here.', hoursAgo: 25 }],
    reactions: [['hartigan', '👋'], ['thomas', '👋']],
  },
  {
    postId: 'dx-post-03',
    replies: [{ author: 'thomas', body: 'A laptop with a recent browser is all you need.', hoursAgo: 13 }],
    reactions: [['thomas', '👍']],
  },
  {
    postId: 'dx-post-07',
    replies: [{ author: 'francois', body: 'Yes, keynotes and main stage talks are recorded.', hoursAgo: 2 }],
    reactions: [['francois', '👍'], ['min', '👀']],
  },
];
