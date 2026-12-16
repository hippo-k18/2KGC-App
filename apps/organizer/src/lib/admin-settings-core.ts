/**
 * The sentence Admin Settings shows after a save (T599): what attendees can
 * do now. All on is one short line; anything off is named, with what still
 * works, so an organizer is not left guessing what the switch broke.
 */
export function adminSettingsSavedSentence(s: {
  listVisible: boolean;
  contactSharing: boolean;
  messaging: boolean;
}): string {
  if (s.listVisible && s.contactSharing && s.messaging) {
    return 'Saved. Attendees can browse the attendee list, swap contact details and message each other.';
  }
  const parts: string[] = [];
  if (!s.listVisible) {
    parts.push('The attendee list is hidden from attendees. Organizers still see it.');
  }
  if (!s.contactSharing) {
    parts.push('Contact sharing is off: nobody can swap details, and contacts already made stay.');
  }
  if (!s.messaging) {
    parts.push(
      'Messaging is off: nobody can start a conversation or send a message, and what people have already said stays readable.',
    );
  }
  return `Saved. ${parts.join(' ')}`;
}
