/**
 * Whether the topic screen should move to the topic a post was filed in, when
 * the server acknowledges the write (T595, from T588).
 *
 * The acknowledgement can arrive minutes later on bad wifi or offline. By then
 * the person may be somewhere else in the app, and moving them would pull them
 * back to a topic they left. So: only while this topic screen is still the
 * one in front of them, and only to a different topic. The sample-to-real
 * case is already followed at once by the screen's `successor` effect, from
 * the pending write.
 */
export function followFiledTopic(filedTopicId: string, currentTopicId: string | undefined, focused: boolean): boolean {
  return focused && filedTopicId !== '' && filedTopicId !== currentTopicId;
}
