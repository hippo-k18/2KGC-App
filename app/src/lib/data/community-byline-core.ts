import { DELETED_USER_ID, DELETED_USER_NAME } from '@kgc/shared';

/**
 * Who wrote a post or a reply, as the board draws it (T541).
 *
 * Before T541 your own post had no byline at all on the board, and "You" in
 * place of your name on the post, so it looked like a different kind of post.
 * Now everyone's byline is built here, yours included, from the same fields:
 * avatar, name, title and company, and the time. Yours adds `isMe`, which the
 * screen draws as a small "You" tag and nothing more.
 */
export interface Author {
  uid: string;
  name: string;
  title?: string;
  company?: string;
  photoURL?: string;
  interests?: string[];
  isMe: boolean;
}

/** The person's role line: "Title, Company", either alone, or nothing. */
export function roleLine(a: Pick<Author, 'title' | 'company'> | undefined): string {
  const title = a?.title?.trim();
  const company = a?.company?.trim();
  if (title && company) return `${title}, ${company}`;
  return title || company || '';
}

/** What goes where the time goes: "Sending" while a write is on its way. */
export function timeLine(relativeTime: string, pending?: boolean): string {
  return pending ? 'Sending…' : relativeTime;
}

interface Person {
  uid: string;
  name: string;
  title?: string;
  company?: string;
  photoURL?: string;
  interests?: string[];
}

/**
 * The author of `uid`: me from my own profile (which exists even when I am
 * not listed in the directory), anyone else from the directory or the sample
 * people, a deleted account by its placeholder, and otherwise undefined,
 * which the screen draws as "Attendee" with no face.
 */
export function resolveAuthor(
  uid: string | undefined,
  me: { uid: string; profile: Partial<Person> | null } | null,
  listed: ReadonlyMap<string, Person>,
): Author | undefined {
  if (!uid) return undefined;
  if (me && uid === me.uid) {
    const entry = listed.get(uid);
    const p = me.profile ?? {};
    return {
      uid,
      name: p.name?.trim() || entry?.name || 'You',
      title: p.title ?? entry?.title,
      company: p.company ?? entry?.company,
      photoURL: p.photoURL ?? entry?.photoURL,
      interests: p.interests ?? entry?.interests,
      isMe: true,
    };
  }
  if (uid === DELETED_USER_ID) return { uid, name: DELETED_USER_NAME, isMe: false };
  const p = listed.get(uid);
  return p
    ? { uid, name: p.name, title: p.title, company: p.company, photoURL: p.photoURL, interests: p.interests, isMe: false }
    : undefined;
}
