import { useQueryClient } from '@tanstack/react-query';

import { EmptyBlock, ErrorBlock, LoadingBlock, SectionTitle, TutorScreen } from '@/components/tutor-ui';

import { PastSessionsHistory, pastSessionsKey } from './past-sessions-history';
import { useUnloggedSessions } from './queries';
import { SessionRows } from './session-list';

export function TutorLogsScreen() {
  const client = useQueryClient();
  const unlogged = useUnloggedSessions();

  return (
    <TutorScreen title="Tutor logs" largeTitle={false}
      refreshing={unlogged.isRefetching}
      onRefresh={() => {
        void client.refetchQueries({ queryKey: pastSessionsKey, type: 'active' });
        if (unlogged.isEnabled) void unlogged.refetch();
      }}>
      <SectionTitle>Unlogged sessions</SectionTitle>
      {unlogged.isError ? <ErrorBlock message={unlogged.error.message} /> : null}
      {unlogged.fetchStatus === 'fetching' && unlogged.isPending ? <LoadingBlock label="Checking for unlogged sessions…" /> : null}
      {unlogged.data?.length ? <SessionRows sessions={unlogged.data} log fromTutorLogs /> : null}
      {unlogged.data?.length === 0 ? <EmptyBlock>All caught up.</EmptyBlock> : null}
      <PastSessionsHistory />
    </TutorScreen>
  );
}
