'use client';

import type { UseFormReturn } from 'react-hook-form';
import type { Editor } from '@tiptap/react';
import type { Folder, NoteFormData } from '../types';
import { NotePropertiesPanel } from './NotePropertiesPanel';
import { DocumentSkillPublication } from '@/features/files-workspace/components/DocumentSkillPublication';
import { NoteTableOfContents } from './NoteTableOfContents';
import { EntitySidebarCard, EntitySidebarCards } from '@/shared/components/EntitySidebarCard';

interface NoteDocumentSidebarPanelProps {
  form: UseFormReturn<NoteFormData>;
  folders?: Folder[];
  editable?: boolean;
  editor: Editor | null;
  noteId?: string;
  revision?: number;
  canPublishSkill?: boolean;
  onViewModeInteract?: () => void;
}

export function NoteDocumentSidebarPanel({
  form,
  folders,
  editable = true,
  editor,
  noteId,
  revision,
  canPublishSkill,
  onViewModeInteract,
}: NoteDocumentSidebarPanelProps) {
  return (
    <EntitySidebarCards defaultOpen={['outline', 'properties']}>
      <EntitySidebarCard value="outline" title="Outline">
        <NoteTableOfContents editor={editor} embedded />
      </EntitySidebarCard>

      <EntitySidebarCard value="properties" title="Properties">
        <NotePropertiesPanel
          form={form}
          folders={folders}
          editable={editable}
          embedded
          onViewModeInteract={onViewModeInteract}
        />
      </EntitySidebarCard>
      {noteId && typeof revision === 'number' && Number.isSafeInteger(revision) && (
        <EntitySidebarCard value="agent-skill" title="Agent skill">
          <DocumentSkillPublication key={noteId} noteId={noteId} revision={revision} ready={!!canPublishSkill} />
        </EntitySidebarCard>
      )}
    </EntitySidebarCards>
  );
}
