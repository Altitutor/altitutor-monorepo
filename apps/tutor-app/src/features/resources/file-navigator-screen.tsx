import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';

import { EmptyBlock, TutorScreen } from '@/components/tutor-ui';

import { ResourceFileGrid } from './resource-file-grid';
import { useFileNavigation, type FileNavigation } from './resource-navigation';

export default function FileNavigatorScreen() {
  const router = useRouter();
  const navigationRef = useFileNavigation();
  const [nav, setNav] = useState<FileNavigation | null>(null);
  useEffect(() => { setNav(navigationRef.current); }, [navigationRef]);

  return (
    <TutorScreen title="Files" largeTitle={false}>
      {nav?.files.length ? (
        <ResourceFileGrid files={nav.files} selectedId={nav.currentId} onOpen={(file) => {
          nav.jump(file.id);
          router.back();
        }} />
      ) : <EmptyBlock>Open a file to browse this topic.</EmptyBlock>}
    </TutorScreen>
  );
}
