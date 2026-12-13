import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';

import { FolderTree, type FolderNode } from '@/components/folder-tree';
import { EmptyBlock, ErrorBlock, LoadingBlock, TutorScreen } from '@/components/tutor-ui';

import { getDocumentationTree } from './documentation-api';
import type { DocumentationNode } from './documentation-tree';

export default function DocumentationScreen() {
  const router = useRouter();
  const tree = useQuery({ queryKey: ['tutor-documentation'], queryFn: getDocumentationTree });
  const [selected, setSelected] = useState<string>();

  function toNode(node: DocumentationNode): FolderNode {
    if (node.kind === 'folder') {
      const key = `folder:${node.id}`;
      return {
        key,
        title: node.title,
        icon: 'folder',
        children: node.children.map(toNode),
        onToggle: () => setSelected(key),
      };
    }

    const key = `document:${node.id}`;
    return {
      key,
      title: node.title,
      icon: 'doc.text',
      onOpen: () => {
        setSelected(key);
        router.push({ pathname: '/documentation-document/[documentId]', params: { documentId: node.id, title: node.title } });
      },
    };
  }

  return (
    <TutorScreen title="Docs">
      {tree.isPending ? <LoadingBlock label="Loading docs…" /> : null}
      {tree.isError ? <ErrorBlock message={tree.error.message} /> : null}
      {tree.data?.length === 0 ? <EmptyBlock>No docs are available.</EmptyBlock> : null}
      {tree.data ? <FolderTree nodes={tree.data.map(toNode)} selectedKey={selected} /> : null}
    </TutorScreen>
  );
}
