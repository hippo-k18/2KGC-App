import { TIME_ZONE } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import {
  APP_FEEDBACK_PATH,
  STATUSES,
  STATUS_LABEL,
  imageHref,
  listHref,
  mergeDemoFeedback,
  parseFeedbackFilter,
  parsePage,
} from '@/lib/app-feedback-core';
import { listFeedback } from '@/lib/app-feedback';
import { listDemoFeedback } from '@/lib/demo-feedback';
import { formatWhen } from '@/lib/email-log-core';
import { recordError } from '@/lib/errors';
import { Banner, EmptyState, PER_PAGE, PageHeader, Pagination, Panel, Table, Tabs, Tag, paginate } from '../../../ui';
import { setFeedbackStatusAction } from './actions';
import { FeedbackStatusTag } from './status-tag';
import { FeedbackThumb, NoScreenshot } from './thumb';

export const dynamic = 'force-dynamic';

/**
 * Tools › Moderator Tools › App Feedback (T481): what attendees sent from the
 * phone app with the three-finger long press, newest first. Owners only, by
 * the role rules: no team role covers `tools`.
 *
 * When this server has a Demo Conference key (T522), feedback sent from the
 * demo project is listed too, marked "Demo event" and read-only. Without one,
 * or if the demo read fails, the page is the live list alone.
 */
export default async function AppFeedbackPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOrganizer();
  const sp = await searchParams;
  const status = parseFeedbackFilter(sp.status);
  const page = parsePage(sp.page);

  let result: Awaited<ReturnType<typeof listFeedback>> | null = null;
  let demoFailed = false;
  const [live, demo] = await Promise.allSettled([listFeedback(status), listDemoFeedback()]);
  if (live.status === 'fulfilled') result = live.value;
  else recordError('app-feedback.list', live.reason);
  if (demo.status === 'rejected') {
    demoFailed = true;
    recordError('app-feedback.list-demo', demo.reason);
  } else if (result && demo.value) {
    result = mergeDemoFeedback(result, demo.value, status);
  }

  const header = (
    <PageHeader
      title="App Feedback"
      info={
        <>
          Sent from the app with a three-finger tap or Me &gt; Send feedback. Each one has the comment, the screen and
          the device, and the attendee&apos;s marked-up screenshot. Feedback from the shared demo account has no
          screenshot and shows the name the tester typed.
        </>
      }
    />
  );

  if (!result) {
    return (
      <>
        {header}
        <Panel>
          <Banner kind="danger">The feedback could not be read just now. Reload the page to try again.</Banner>
        </Panel>
      </>
    );
  }

  const total = result.counts.new + result.counts.done;
  const rows = paginate(result.rows, page, PER_PAGE);
  const base = new URLSearchParams(status ? { status } : {});
  const failed = sp.error === 'status';

  return (
    <>
      {header}
      {failed ? <Banner kind="danger">The status could not be saved. Try again.</Banner> : null}
      {demoFailed ? (
        <Banner kind="warning">Feedback from the Demo Conference could not be read just now.</Banner>
      ) : null}
      <Tabs
        tabs={[
          { label: `All (${total})`, href: APP_FEEDBACK_PATH, active: !status },
          ...STATUSES.map((s) => ({
            label: `${STATUS_LABEL[s]} (${result.counts[s]})`,
            href: listHref(s),
            active: status === s,
          })),
        ]}
      />
      <Panel>
        <Table
          cols={[
            { key: 'shot', label: 'Screenshot', className: 'cell-xsm' },
            { key: 'what', label: 'Feedback', className: 'cell-fill' },
            { key: 'from', label: 'From', className: 'cell-sm' },
            { key: 'device', label: 'Device', className: 'cell-sm' },
            { key: 'when', label: 'Received', className: 'cell-sm' },
            { key: 'status', label: 'Status', className: 'cell-sm' },
          ]}
          rowKeys={rows.map((r) => r.id)}
          rows={rows.map((r) => [
            r.hasImage && !r.demo ? (
              <FeedbackThumb key="i" href={imageHref(r.id)} alt={`Screenshot from ${r.sender}`} />
            ) : (
              <NoScreenshot key="i" />
            ),
            <div key="w" className="feedback-text">
              {r.demo ? <Tag color="grey">Demo event</Tag> : null}
              {r.comment ? (
                <p className="feedback-comment">{r.comment}</p>
              ) : (
                <p className="muted feedback-comment">No comment</p>
              )}
              <code className="feedback-screen">{r.screen}</code>
            </div>,
            r.sender,
            <div key="d" className="feedback-device">
              <span>{r.device}</span>
              {r.version ? <span className="muted">App {r.version}</span> : null}
            </div>,
            formatWhen(r.createdAtMs, TIME_ZONE),
            <div key="s" className="feedback-status">
              <FeedbackStatusTag status={r.status} />
              {r.demo ? null : (
                <form action={setFeedbackStatusAction}>
                  <input type="hidden" name="id" value={r.id} />
                  <input type="hidden" name="status" value={r.status === 'new' ? 'done' : 'new'} />
                  <input type="hidden" name="filter" value={status ?? ''} />
                  <input type="hidden" name="page" value={String(page)} />
                  <button type="submit" className="whova-btn-main small secondary">
                    {r.status === 'new' ? 'Mark done' : 'Reopen'}
                  </button>
                </form>
              )}
            </div>,
          ])}
          empty={
            <EmptyState compact>
              {status ? `No feedback is ${STATUS_LABEL[status].toLowerCase()}.` : 'No feedback yet.'}
            </EmptyState>
          }
        />
        <Pagination total={result.rows.length} page={page} perPage={PER_PAGE} baseParams={base} />
      </Panel>
    </>
  );
}
