import { flattenTopicsDfs } from '@altitutor/shared';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';

import { EmptyBlock, TutorScreen } from '@/components/tutor-ui';

import { useFileCounts } from './resource-hooks';
import { useTopicNavigation, type TopicNavigation } from './resource-navigation';
import { TopicTree } from './topic-tree';

export default function TopicNavigatorScreen() {
  const router = useRouter();
  const navigationRef = useTopicNavigation();
  const [nav, setNav] = useState<TopicNavigation | null>(null);
  useEffect(() => { setNav(navigationRef.current); }, [navigationRef]);
  const topicIds = useMemo(() => nav ? flattenTopicsDfs(nav.tree).map((topic) => topic.id) : [], [nav]);
  const fileCounts = useFileCounts(nav?.subjectId ?? '', topicIds);

  return (
    <TutorScreen title="Topics" largeTitle={false}>
      {nav ? (
        <TopicTree tree={nav.tree} currentId={nav.topicId} fileCounts={fileCounts} onOpen={(topic) => {
          nav.jump(topic);
          router.back();
        }} />
      ) : <EmptyBlock>Open a topic to browse this subject.</EmptyBlock>}
    </TutorScreen>
  );
}
