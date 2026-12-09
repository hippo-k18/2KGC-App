import { HeaderBackContext, useNavigationState } from 'expo-router/react-navigation';
import { Link, Stack, router, type Href } from 'expo-router';
import { useContext, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HIT_TARGET, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * Top inset the web tab bar needs from every header. It is zero.
 *
 * expo-router's web stylesheet floats the tab list as a pill over the top of
 * the viewport, and this used to be the 68px every header paid to stay clear
 * of it. `(tabs)/_layout.tsx` now moves the bar to the bottom of the window and
 * reserves its space there, so paying it at the top as well left an empty band
 * above every title. The constant stays so the headers keep one place to look
 * if the bar ever moves again.
 */
export const WEB_TAB_BAR = 0;

/**
 * Top inset for a native-stack header, on web only.
 *
 * `headerStatusBarHeight` is an `@react-navigation/elements` header option that
 * native-stack 7 does not list in its own options type: on a device the header
 * is a real `UINavigationBar` and the value has nowhere to go. Its *web*
 * `NativeStackView` renders `elements`' JavaScript `Header` and spreads every
 * option it does not itself consume straight into it, so the option is honoured
 * there. That gap is the only reason this is a loose object rather than a
 * literal — spreading nothing on native is deliberate, so that the header keeps
 * its own default of `useSafeAreaInsets().top`.
 */
export const HEADER_WEB_INSET: { headerStatusBarHeight?: number } =
  Platform.OS === 'web' ? { headerStatusBarHeight: WEB_TAB_BAR } : {};

/**
 * Stack `screenOptions` for a navigator whose pushed screens show a header.
 *
 * Every nested stack in the app hides the header by default — the tab roots
 * draw their own `TabHeader`, and each pushed screen turns it back on with
 * `PushedHeader`. The web inset lives here rather than only in `PushedHeader`
 * so that a screen which sets `headerShown` some other way still gets it.
 */
export const pushedStackScreenOptions = {
  headerShown: false,
  ...HEADER_WEB_INSET,
};

interface PushedHeaderProps {
  /** Header title. Defaults to none, for screens whose content carries one. */
  title?: string;
  /**
   * The screen this one was pushed from, in words — "Agenda", "Me". Drawn
   * beside the chevron and spoken as "<name>, back".
   */
  backTitle: string;
  /**
   * Where back goes when there is nothing to pop, which is what happens on
   * every deep link and every browser refresh. Without it the only way off the
   * screen is the URL bar.
   */
  backHref: Href;
  /**
   * Set this when back really does land on `backTitle` even though that screen
   * is not below this one in *this* stack.
   *
   * Only the inbox can say so, and only because every tab's Messages action
   * passes a `from`. Everywhere else, a pushed screen with an empty stack of its
   * own pops the stack above and lands somewhere it has no way to name — so the
   * label falls back to a plain "Back" rather than claiming a destination it
   * cannot check.
   */
  popsToBackTitle?: boolean;
  /** Trailing action, drawn in the header's right slot. */
  headerRight?: () => ReactNode;
  /** A custom title view: a thread's avatar and name. Otherwise the bar has no title. */
  headerTitle?: () => ReactNode;
}

/**
 * The header for a screen that was pushed onto a nested stack.
 *
 * ## Why this exists rather than four lines of `<Stack.Screen options>`
 *
 * Three separate things were wrong with the per-screen options it replaces, and
 * all three are properties of *where the screen sits*, not of the screen:
 *
 * 1. **The chevron was drawn underneath the web tab bar.** `HEADER_WEB_INSET`
 *    is the fix. Before it, `document.elementFromPoint()` at the middle of the
 *    chevron returned the tab pill, so a real click switched tabs instead of
 *    going back — the chevron was unreachable on every pushed screen inside a
 *    tab.
 *
 * 2. **Screens reached by deep link had no back button at all.** React
 *    Navigation only draws one when the stack has something to pop or a parent
 *    supplies one; open `/agenda/<id>` in a fresh tab and the Agenda stack
 *    holds exactly one route. `backHref` gives those screens a real way out.
 *
 * 3. **The label leaked the router group name.** A pushed screen with nothing
 *    below it in its own stack inherits the *parent* stack's back target, and
 *    the parent's previous route is the group `(tabs)` — so `/messages`
 *    announced itself as "(tabs), back" and linked to whichever tab's URL
 *    happened to be sitting on the route params. Naming the destination here
 *    makes it deterministic.
 *
 * On iOS and Android the platform's own back button is left in place whenever
 * there is something to pop, so the native chrome and the swipe-back gesture
 * are untouched. The button below is used on web always, and on device when
 * this stack has nothing below the screen: a deep link, or the first screen of
 * a nested stack, where the platform would otherwise draw nothing.
 */
export function PushedHeader({
  title = '',
  backTitle,
  backHref,
  popsToBackTitle = false,
  headerRight,
  headerTitle,
}: PushedHeaderProps) {
  // The same two conditions React Navigation uses to decide whether to draw a
  // back button at all (`NativeStackView`, `headerBack`): something below us in
  // this stack, or a back target handed down by the stack above.
  const colors = useTheme();
  const stackIndex = useNavigationState((state) => state.index);
  const parentBack = useContext(HeaderBackContext);
  const canPopHere = stackIndex > 0;
  const canPop = canPopHere || parentBack != null;

  return (
    <Stack.Screen
      options={{
        headerShown: true,
        title,
        // The redesign's pushed bar: back chevron and the previous screen's
        // name in the accent, actions on the right, no title. The content's
        // own title carries the screen name, and VoiceOver still reads
        // `title` as the screen's name.
        headerTitle: headerTitle ?? '',
        headerStyle: { backgroundColor: colors.background },
        headerShadowVisible: false,
        headerTintColor: colors.tint,
        headerBackTitle: backTitle,
        ...HEADER_WEB_INSET,
        headerLeft:
          // On device the native button is used only when this stack itself
          // has something to pop. The first screen of a nested stack (the
          // Messages inbox) relied on the parent's back target, and iOS 26
          // draws nothing for it, so the inbox had no way back (T464).
          Platform.OS === 'web' || !canPopHere
            ? ({ tintColor }) => (
                <BackButton
                  // Popping the *parent* stack lands somewhere this screen
                  // cannot name — whichever tab you were on, which is not
                  // `backTitle`. Say the neutral thing rather than a confident
                  // wrong one, unless the caller knows better.
                  label={canPopHere || !canPop || popsToBackTitle ? backTitle : 'Back'}
                  href={backHref}
                  pop={canPop}
                  // expo-router 57 types this as a ColorValue; ours are
                  // always plain strings, and `Icon` only takes one.
                  tintColor={typeof tintColor === 'string' ? tintColor : colors.tint}
                />
              )
            : undefined,
        headerRight,
      }}
    />
  );
}

/**
 * Chevron and label, wired to `router.back()` — or to `href` when there is no
 * history, which is the deep-link case.
 *
 * It is a `Link` so that web gets a real `<a href>`: the destination is
 * meaningful (it is where the button goes when the stack is empty), the control
 * is addressable as a link, and "open in new tab" does something sensible.
 * `event.preventDefault()` stops `Link`'s own navigation so an ordinary press
 * pops instead of pushing a second copy of the parent screen.
 *
 * Deliberately not `HeaderBackButton` from `@react-navigation/elements`: that
 * one defers its `onPress` through `requestAnimationFrame`, which never fires
 * while the document is hidden. A backgrounded browser tab is enough to make
 * every back button in the app silently stop working, with the handler running
 * to completion and nothing happening.
 */
function BackButton({
  label,
  href,
  pop,
  tintColor,
}: {
  label: string;
  href: Href;
  pop: boolean;
  tintColor?: string;
}) {
  return (
    <Link
      href={href}
      // Only reached when there is no history: this replaces the dead-end entry
      // rather than stacking another one behind it.
      replace
      asChild
      onPress={(event) => {
        if (!pop) return;
        // `Link` treats a prevented event as already handled and stays put,
        // which is what we want when there is a screen to pop back to.
        event.preventDefault();
        router.back();
      }}>
      {/*
        `style` is a plain object, not the usual `({ pressed }) => …` callback:
        `asChild` hands this element to a Radix `Slot`, which merges the two
        `style` props by spreading them into one another, and spreading a
        function yields `{}`. That silently dropped the row layout and left the
        chevron stacked on top of its label. The pressed state moves to the
        inner view instead, where nothing merges it away.
      */}
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={label === 'Back' ? 'Go back' : `${label}, back`}
        hitSlop={Spacing.sm}
        style={styles.backButton}>
        {({ pressed }) => (
          <View style={[styles.backButtonRow, { opacity: pressed ? 0.4 : 1 }]}>
            {/* Android's own back is a bare arrow, so this matches the native
                button on every other Android screen; the label is spoken. */}
            {Platform.OS === 'android' ? (
              <Icon name="arrow.left" size={24} color={tintColor} />
            ) : (
              <>
                <Icon name="chevron.left" size={22} color={tintColor} />
                <Text variant="body" style={tintColor ? { color: tintColor } : undefined}>
                  {label}
                </Text>
              </>
            )}
          </View>
        )}
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  backButton: {
    justifyContent: 'center',
    // The full 44 rather than the usual "draw smaller, make it up with
    // hitSlop": react-native-web drops `hitSlop` entirely, so on the browser
    // preview the drawn box is the whole target.
    minHeight: HIT_TARGET,
    paddingRight: Spacing.sm,
  },
  backButtonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 1,
  },
});
