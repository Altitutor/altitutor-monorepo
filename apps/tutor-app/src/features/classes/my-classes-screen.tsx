import { useRouter } from 'expo-router';

import { Card, EmptyBlock, ErrorBlock, LoadingBlock, TappableRow, TutorScreen } from '@/components/tutor-ui';

import { useTutorClasses } from './queries';
import { sessionTitle } from './session-model';

export function MyClassesScreen() {
  const router = useRouter();
  const classes = useTutorClasses();

  return (
    <TutorScreen title="My classes" largeTitle={false} refreshing={classes.isRefetching} onRefresh={() => void classes.refetch()}>
      {classes.isPending ? <LoadingBlock label="Loading your classes…" /> : null}
      {classes.isError ? <ErrorBlock message={classes.error.message} /> : null}
      {classes.data?.length === 0 ? <EmptyBlock>You are not assigned to any classes yet.</EmptyBlock> : null}
      {classes.data?.length ? (
        <Card divided>
          {classes.data.map((row) => {
            if (!row.id) return null;
            const classId = row.id;
            return (
              <TappableRow
                key={classId}
                title={sessionTitle(row)}
                accent={row.subject_color}
                detail={[row.schedule_summary_short, row.room].filter(Boolean).join(' · ')}
                onPress={() => router.push({ pathname: '/class/[classId]', params: { classId } })}
              />
            );
          })}
        </Card>
      ) : null}
    </TutorScreen>
  );
}
