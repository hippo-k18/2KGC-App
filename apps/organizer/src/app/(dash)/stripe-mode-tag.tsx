import { stripeStatus } from '@/lib/stripe';
import { Tag } from './ui';

/**
 * The live / test / not connected tag on the money screens (T599).
 *
 * Read from whichever Stripe key the dashboard holds, the same rule as
 * `stripeIsLive()`. Production holds only the restricted discounts key, and
 * these screens used to say "Stripe not connected" there while live sales went
 * through.
 */
export function StripeModeTag() {
  const { mode } = stripeStatus();
  if (mode === 'none') return <Tag color="grey">Stripe not connected</Tag>;
  return (
    <Tag color={mode === 'live' ? 'green' : 'orange'} fill="outline">
      {mode === 'live' ? 'Stripe live' : 'Stripe test mode'}
    </Tag>
  );
}
