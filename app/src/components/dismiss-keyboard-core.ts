/**
 * The responder handlers behind `DismissKeyboard`, free of React Native so
 * they can be tested on their own.
 *
 * ## Why it claims nothing while the keyboard is down (T504)
 *
 * The wrapper sits above every screen, so it is an ancestor of every scroll
 * view in the app. On iOS, React Native's scroll view refuses to start a
 * scroll whenever any ancestor is the JS responder
 * (`RCTScrollViewComponentView._shouldDisableScrollInteraction`, read from
 * `touchesShouldCancelInContentView`). The wrapper used to be a `Pressable`,
 * which claims every touch nothing deeper wants, including a touch on a
 * list's card or empty space. Whenever JavaScript granted it that touch before
 * the finger had moved far enough for the scroll view to take over (a finger
 * that rests a moment before dragging, or JavaScript busy rendering), the list
 * would not scroll at all until the finger lifted. That was the "sometimes I
 * can't scroll" on build 4, and on build 3 too.
 *
 * With the keyboard down there is nothing to close, so it claims nothing. With
 * the keyboard up it claims an unhandled tap and closes the keyboard on
 * release, as before. Scroll views close the keyboard themselves on a tap in
 * their empty space (`keyboardShouldPersistTaps`, 'never' or 'handled'), and
 * they claim that touch before this wrapper is asked.
 */
export function dismissResponder({
  keyboardVisible,
  dismiss,
}: {
  keyboardVisible: () => boolean;
  dismiss: () => void;
}) {
  return {
    onStartShouldSetResponder: () => keyboardVisible(),
    onMoveShouldSetResponder: () => false,
    onResponderTerminationRequest: () => true,
    onResponderRelease: () => dismiss(),
  };
}
