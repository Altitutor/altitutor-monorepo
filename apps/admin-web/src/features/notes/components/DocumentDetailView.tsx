"use client";
import { adminPageHeaderClass } from "@/shared/components/adminPageHeaderStyle";
import { AccessoryBreadcrumb } from "@/shared/components/accessory-panel/AccessoryBreadcrumb";
import { useAccessoryTitle } from "@/shared/hooks/useAccessoryTitle";

import { useRef, useState } from "react";
import { useForm, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import type { Editor } from "@tiptap/react";
import {
  Form,
  FormField,
  FormItem,
  FormControl,
  type RichTextEditorRef,
} from "@altitutor/ui";
import { useWorkItemEditor } from "@/features/work-item-editing/useWorkItemEditor";
import {
  EditorCloseConfirmDialog,
  EditorControls,
  EditorFooterActions,
  EditorNotices,
  WorkItemEditableContext,
} from "@/features/work-item-editing/EditorControls";
import {
  documentFromRecord,
  documentToRecord,
} from "@/features/work-item-editing/fields";
import { EntityResizablePanels } from "@/shared/components/EntityResizablePanels";
import { AdminRichTextEditorWithImages } from "@/features/rich-text-images";
import { useMentionSuggestions } from "@/shared/hooks/useMentionSuggestions";
import { DOCUMENT_TITLE_FIELD_CLASS } from "../constants/documentTitle";
import { useFitDocumentTitle } from "../hooks/useFitDocumentTitle";
import { useFolders } from "../api/queries";
import { NoteDocumentSidebarPanel } from "./NoteDocumentSidebarPanel";
import type { NoteFormData } from "../types";
import { EditDocumentDialog } from "./EditDocumentDialog";
import { ActionsMenu } from "@/shared/components/ActionsMenu";
import { SaveAsTemplateDialog } from "@/features/rich-text-templates/components/SaveAsTemplateDialog";

const schema = z.object({
  title: z.string().min(1, "Title is required"),
  content: z.unknown().optional(),
  folder_id: z.string().nullable().optional(),
  project_id: z.string().nullable().optional(),
  is_tutor_documentation: z.boolean().optional(),
});
export function DocumentDetailView({
  noteId,
  onClose,
  variant,
}: {
  noteId: string;
  onClose: () => void;
  variant: "page" | "dialog";
}) {
  const form = useForm<NoteFormData>({
    resolver: zodResolver(schema) as Resolver<NoteFormData>,
    defaultValues: {
      title: "",
      content: "",
      folder_id: null,
      project_id: null,
      is_tutor_documentation: false,
    },
  });
  const editor = useWorkItemEditor({
    kind: "document",
    id: noteId,
    form,
    fromRecord: documentFromRecord,
    toRecord: documentToRecord,
    onClose,
  });
  useAccessoryTitle(form.watch("title"));
  const { data: folders } = useFolders();
  const titleRef = useRef<HTMLInputElement>(null);
  const richTextRef = useRef<RichTextEditorRef>(null);
  const [instance, setInstance] = useState<Editor | null>(null);
  const [linkedId, setLinkedId] = useState<string | null>(null);
  const [saveTemplate, setSaveTemplate] = useState(false);
  const [sidebarToggleTarget, setSidebarToggleTarget] = useState<HTMLDivElement | null>(null);
  useFitDocumentTitle(titleRef, form.watch("title"));
  const mentions = useMentionSuggestions({
    excludeIds: [noteId],
  });
  return (
    <WorkItemEditableContext.Provider value={editor.editable}>
      <div
        className="h-full min-h-0 flex flex-col overflow-hidden"
        data-rich-text-toolbar-container
        data-work-item-detail
      >
        <div className={adminPageHeaderClass} data-admin-page-header>
          <AccessoryBreadcrumb currentTitle={form.watch("title")} ownerIds={[form.watch("project_id")]} />
          <div className="flex shrink-0 items-center gap-2">
            {
              <>
                <EditorControls editor={editor} />
                <ActionsMenu
                  type="document"
                  entityId={noteId}
                  propertyActions={{ editable: editor.editable, ready: Boolean(editor.session) }}
                  copyTagDisplayText={
                    form.watch("title") || "Untitled document"
                  }
                  onDelete={() => {
                    if (!editor.editable) return;
                    if (window.confirm("Permanently delete this document?"))
                      void editor.remove();
                  }}
                  richTextTemplateConfig={{
                    getEditor: () =>
                      editor.editable
                        ? (richTextRef.current?.getEditor() ?? null)
                        : null,
                    getCurrentContent: () => form.getValues("content") ?? null,
                    onSaveAsTemplateClick: () => setSaveTemplate(true),
                  }}
                />
                <div ref={setSidebarToggleTarget} className="empty:hidden" />
              </>
            }
          </div>
        </div>
        <EditorNotices editor={editor} />
        {!editor.session ? (
          <p className="p-6">Opening document…</p>
        ) : (
          <Form {...form}>
            <form
              className="flex-1 min-h-0 flex"
              onSubmit={(event) => {
                event.preventDefault();
                void editor.save();
              }}
            >
              <EntityResizablePanels
                toggleTarget={sidebarToggleTarget}
                id={`document-${noteId}-panels`}
                main={
                  <div className="flex h-full min-h-0 flex-col overflow-hidden">
                    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
                      <div className="mx-auto max-w-3xl p-6 space-y-4">
                        <FormField
                          control={form.control}
                          name="title"
                          render={({ field }) => (
                            <FormItem>
                              <FormControl>
                                <input
                                  {...field}
                                  ref={titleRef}
                                  readOnly={!editor.editable}
                                  placeholder="Untitled"
                                  className={`${DOCUMENT_TITLE_FIELD_CLASS} w-full bg-transparent outline-none`}
                                />
                              </FormControl>
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name="content"
                          render={({ field }) => (
                            <FormItem>
                              <FormControl>
                                <AdminRichTextEditorWithImages
                                  ref={richTextRef}
                                  content={field.value}
                                  onChange={field.onChange}
                                  onChangeDebounceMs={0}
                                  onEditorReady={setInstance}
                                  editable={editor.editable}
                                  context="notes_documents"
                                  mentionSuggestions={mentions}
                                  onMentionClick={(detail) => {
                                    if (
                                      detail.type === "note" &&
                                      detail.id !== noteId
                                    ) {
                                      setLinkedId(detail.id);
                                      return true;
                                    }
                                    return false;
                                  }}
                                  floatingToolbar
                                />
                              </FormControl>
                            </FormItem>
                          )}
                        />
                      </div>
                    </div>
                  </div>
                }
                sidebar={
                  <NoteDocumentSidebarPanel
                    form={form}
                    folders={folders ?? []}
                    editable={editor.editable}
                    editor={instance}
                    noteId={noteId}
                    revision={Number(editor.session.record.admin_revision)}
                    canPublishSkill={editor.editable && !editor.dirty && !editor.saving && !editor.conflicts.length}
                  />
                }
              />
            </form>
          </Form>
        )}
        {variant === "dialog" ? (
          <div className="shrink-0 border-t bg-card px-6 py-4">
            <EditorFooterActions editor={editor} />
          </div>
        ) : null}
      </div>
      <EditorCloseConfirmDialog editor={editor} />
      <SaveAsTemplateDialog
        isOpen={saveTemplate}
        onClose={() => setSaveTemplate(false)}
        initialContent={form.getValues("content") ?? null}
        onSuccess={() => setSaveTemplate(false)}
      />
      {linkedId && (
        <EditDocumentDialog
          isOpen
          noteId={linkedId}
          onClose={() => setLinkedId(null)}
        />
      )}
    </WorkItemEditableContext.Provider>
  );
}
