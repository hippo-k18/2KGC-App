import { useEffect } from 'react';
import { FlatList, View } from 'react-native';
import { SponsorBanner } from '@/components/sponsor-banner';

import { CATEGORY_TILE, CategoryTile } from '@/components/category-tile';
import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { groupEdge } from '@/components/list-row';
import { PushedHeader } from '@/components/pushed-header';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Spacing } from '@/constants/theme';
import { usePullToRefresh } from '@/hooks/use-pull-to-refresh';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAnnouncements } from '@/lib/data/announcements';
import { useAnnouncementsSeen } from '@/lib/data/announcements-seen';

import { relative } from './index';

/**
 * The board behind Whova's pinned "Organizer Announcements" row.
 *
 * Whova's Community tab opens with a pinned, organizer-only board that
 * attendees can read but not post to, and it is the only genuinely *pinned*
 * thing this app has data for — `announcements` is exactly that collection.
 * Community's pinned row would otherwise be a control that goes nowhere.
 *
 * Read-only by construction: `firestore.rules` allows organizers to write
 * announcements and everyone else only to read them, so there is no composer
 * here and no empty "reply" affordance pretending otherwise.
 *
 * No new query — `useAnnouncements()` is the same listener the Home screen
 * already holds, so opening this screen costs nothing beyond the render.
 */
export default function AnnouncementsScreen() {
  const colors = useTheme();
  const { announcements, error, retry } = useAnnouncements();
  const { refreshControl } = usePullToRefresh([retry]);
  const { user } = useAuth();
  const { seenUpTo, markSeen } = useAnnouncementsSeen(user?.uid);

  // Opening the list is reading it: the "N new" on Community's row clears,
  // and one that arrives while the list is open counts as seen too.
  useEffect(() => {
    if (seenUpTo === undefined || !announcements.length) return;
    markSeen(announcements.map((a) => a.createdAt?.toMillis?.() ?? null));
  }, [announcements, seenUpTo, markSeen]);

  return (
    <>
      <PushedHeader title="Announcements" backTitle="Community" backHref="/community" />
      <FlatList
        style={{ flex: 1, backgroundColor: colors.background }}
        data={announcements}
        refreshControl={refreshControl}
        keyExtractor={(a) => a.id}
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: Layout.cardGutter,
          paddingBottom: Spacing.xxl,
        }}
        ListHeaderComponent={
          <>
            <Text
              variant="title"
              accessibilityRole="header"
              style={{
                paddingHorizontal: Layout.titleGutter - Layout.cardGutter,
                paddingTop: Spacing.sm,
                paddingBottom: Spacing.md,
              }}>
              Announcements
            </Text>
            {/* Sponsor banner, Announcements (T566). The list is already inset, so no second gutter. */}
            <SponsorBanner placement="announcements" style={{ paddingHorizontal: 0, paddingBottom: Spacing.md }} />
          </>
        }
        renderItem={({ item, index }) => (
          <View
            style={[
              { backgroundColor: colors.surface },
              groupEdge(
                colors.hairline,
                index === 0,
                index === (announcements?.length ?? 0) - 1,
              ),
            ]}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: Spacing.sm + Spacing.xs,
                paddingHorizontal: Spacing.md,
                paddingVertical: Spacing.md,
              }}>
              <CategoryTile icon="megaphone" tint="red" />
              <View style={{ flex: 1, gap: Spacing.xs }}>
                <Text variant="heading">{item.title}</Text>
                {/* Uncapped. This is the screen someone opens to read a room
                    change in full; two lines of it is not an announcement. */}
                <Text variant="callout" tone="body">
                  {item.body}
                </Text>
                <Text variant="subhead" tone="tertiary">
                  {relative(item.createdAt)}
                </Text>
              </View>
            </View>

            {/* Inset left to the text column, `Spacing.md` off the right edge.
                Not drawn under the last one, where the card's own bottom edge
                already closes the group. */}
            {index < (announcements?.length ?? 0) - 1 ? (
              <View
                style={{
                  height: HAIRLINE,
                  backgroundColor: colors.hairline,
                  marginLeft: Spacing.md + CATEGORY_TILE + Spacing.sm + Spacing.xs,
                  marginRight: Spacing.md,
                }}
              />
            ) : null}
          </View>
        )}
        ListEmptyComponent={
          // "No announcements yet" over a refused read is the most costly version
          // of this bug in the app: this is the screen an attendee opens to check
          // whether a room has moved.
          error ? (
            <DataError error={error} subject="organizer announcements" onRetry={retry} />
          ) : (
            <EmptyState
              icon="megaphone"
              title="Not inputted yet"
            />
          )
        }
      />
    </>
  );
}
