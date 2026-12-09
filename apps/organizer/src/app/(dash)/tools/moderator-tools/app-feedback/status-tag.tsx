import type { FeedbackStatus } from '@kgc/shared';
import { STATUS_LABEL } from '@/lib/app-feedback-core';
import { Tag } from '../../../ui';

export function FeedbackStatusTag({ status }: { status: FeedbackStatus }) {
  return (
    <Tag color={status === 'new' ? 'blue' : 'green'} small>
      {STATUS_LABEL[status]}
    </Tag>
  );
}
