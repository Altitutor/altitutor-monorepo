import type { ResourceTopicNode } from '@altitutor/shared';

import { FolderTree, type FolderNode } from '@/components/folder-tree';

export function TopicTree({ tree, currentId, fileCounts, onOpen }: {
  tree: ResourceTopicNode[];
  currentId?: string;
  fileCounts?: Map<string, number>;
  onOpen: (topic: ResourceTopicNode) => void;
}) {
  function toNode(topic: ResourceTopicNode): FolderNode {
    return {
      key: topic.id,
      title: topic.name === topic.code ? '' : topic.name,
      code: topic.code,
      count: fileCounts?.get(topic.id),
      children: topic.children.map(toNode),
      onOpen: () => onOpen(topic),
    };
  }

  return <FolderTree nodes={tree.map(toNode)} selectedKey={currentId} expandRoot plain={!currentId} />;
}
