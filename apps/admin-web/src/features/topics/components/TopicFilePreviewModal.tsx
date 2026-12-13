'use client';

import { useQuery } from '@tanstack/react-query';
import { Button } from '@altitutor/ui';
import { FileWorkspaceDetail, useWorkspaceFile } from '@/features/files-workspace/components/FileWorkspaceDetail';
import { AdminDialogShell } from '@/shared/components/dialog-shell';
import type { FilePreviewModalProps } from '@/shared/components/files/FilePreviewModal';
import { topicsFilesApi } from '../api/topics-files';

export function TopicFilePreviewModal({
  isOpen, onClose, topicFileId, fileId, onEdit, showInPaneHistory,
}: Pick<FilePreviewModalProps, 'isOpen' | 'onClose' | 'fileId' | 'onEdit' | 'showInPaneHistory' | 'topicName' | 'fileCode'> & {
  topicFileId?: string | null;
}) {
  const topicFile = useQuery({
    queryKey: ['workspace-preview-topic-file', topicFileId],
    queryFn: () => topicsFilesApi.getTopicFile(topicFileId!),
    enabled: isOpen && !fileId && !!topicFileId,
  });
  const id = isOpen ? fileId ?? topicFile.data?.file_id ?? null : null;
  const preview = useWorkspaceFile(id);
  if (!isOpen) return null;
  if (!id) return (
    <AdminDialogShell open onClose={onClose} title="File preview">
      {topicFile.isError
        ? <div className="space-y-2"><p role="alert">Could not load the file.</p>
            <Button variant="outline" onClick={() => void topicFile.refetch()}>Retry</Button></div>
        : topicFile.isPending && topicFileId ? <p role="status">Loading file…</p> : <p>File not found.</p>}
    </AdminDialogShell>
  );
  return <FileWorkspaceDetail id={id} query={preview} onClose={onClose} fromTopic showInPaneHistory={showInPaneHistory}
    onEditTopicResource={topicFileId && onEdit ? () => { onClose(); onEdit(topicFileId); } : undefined} />;
}
