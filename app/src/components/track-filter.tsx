import { DropdownFilter } from '@/components/dropdown-filter';

export interface TrackOption {
  id: string;
  name: string;
  color?: string;
}

/**
 * The agenda's track filter: an "All tracks" button that unfolds a list of
 * tracks straight down from itself.
 *
 * It was a bottom sheet that slid up behind a grey dim (T489); the owner
 * found that animation "so so so bad" and asked for it to come down from the
 * button. The list takes several tracks at once and gives each a session
 * count, so a track with nothing today is visible before it is ticked.
 * Ticking filters the agenda straight away; there is no Apply.
 */
export function TrackFilter({
  tracks,
  selected,
  counts,
  countScope,
  onChange,
}: {
  tracks: TrackOption[];
  selected: string[];
  /** Sessions per track id in the current scope. */
  counts: Map<string, number>;
  /** What the counts cover: "Wednesday 5 May", "Sessions in your search". */
  countScope: string;
  onChange: (next: string[]) => void;
}) {
  return (
    <DropdownFilter
      testID="tracks-filter"
      options={tracks.map((t) => ({
        id: t.id,
        label: t.name,
        color: t.color,
        count: counts.get(t.id) ?? 0,
      }))}
      selected={selected}
      onChange={onChange}
      allLabel="All tracks"
      noun="Tracks"
      subtitle={countScope}
      icon="slider.horizontal.3"
      countNoun={['session', 'sessions']}
    />
  );
}
