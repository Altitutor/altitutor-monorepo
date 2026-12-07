"use client";
import { RetainedDeletionMessage } from "@/shared/components/RetainedDeletionMessage";

import { ActionsMenu } from "@/shared/components/ActionsMenu";
import { PrimaryEntityBreadcrumb } from "@/shared/components/PrimaryEntityBreadcrumb";
import { insetAdminPageHeaderClass } from "@/shared/components/adminPageHeaderStyle";

import { useState, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button, Badge, Separator } from "@altitutor/ui";
import { Input, Label } from "@altitutor/ui";
import { SearchableSelect } from "@altitutor/ui";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@altitutor/ui";
import {
  TrashIcon,
  Loader2,
  AlertTriangle,
  ArrowLeft,
  Plus,
} from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useToast } from "@altitutor/ui";
import { getSubjectColorStyle } from "@/shared/utils";
import {
  useTopicById,
  useTopics,
  useDeleteTopic,
  useTopicsBySubject,
  useTopicFilesByTopic,
  useTopicUpdate,
  type FileReorderUpdate,
  type SolutionLink,
} from "@/features/topics/hooks";
import { useSubjects } from "@/features/subjects/hooks/useSubjectsQuery";
import { TopicNode } from "@/features/topics/components/TopicsHierarchy";
import { DraggableTopicsList } from "@/features/topics/components/DraggableTopicsList";
import { WorkspaceTopicFiles } from "@/features/files-workspace/components/WorkspaceTopicFiles";
import { TopicFilesList } from "@/features/topics/components/TopicFilesList";
import { DraggableFilesList } from "@/features/topics/components/DraggableFilesList";
import { AddTopicModal } from "@/features/topics/components/AddTopicModal";
import { AddResourceFileModal } from "@/features/topics/components/AddResourceFileModal";
import { EditTopicFileModal } from "@/features/topics/components/EditTopicFileModal";
import { buildTopicTree } from "@/features/topics/utils/codes";
import { FlashcardManager } from "@/features/flashcards";
import { AdminLoadingSkeleton } from "@/shared/components";
import {
  PropertyForm,
  PropertyFormRow,
} from "@/shared/components/PropertyForm";

const formSchema = z.object({
  name: z.string().min(1, "Topic name is required"),
  subject_id: z.string().min(1, "Subject is required"),
  parent_id: z.string().optional(),
});

type FormData = z.infer<typeof formSchema>;

export function TopicDetailView({
  id,
  subjectId,
}: {
  id: string;
  subjectId?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [isEditing, setIsEditing] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [isAddTopicModalOpen, setIsAddTopicModalOpen] = useState(false);
  const [addTopicParentId, setAddTopicParentId] = useState<string | undefined>(
    undefined,
  );
  const [isAddResourceModalOpen, setIsAddResourceModalOpen] = useState(false);
  const [isEditFileModalOpen, setIsEditFileModalOpen] = useState(false);
  const [editingFileId, setEditingFileId] = useState<string | null>(null);
  const [reorderedChildren, setReorderedChildren] = useState<
    Array<{ id: string; index: number }>
  >([]);

  const [reorderedFiles, setReorderedFiles] = useState<FileReorderUpdate[]>([]);
  const [solutionLinks, setSolutionLinks] = useState<SolutionLink[]>([]);
  const [solutionUnlinks, setSolutionUnlinks] = useState<string[]>([]);

  const { data: topic, isLoading, error } = useTopicById(id);
  useEffect(() => {
    if (topic && pathname.startsWith('/topics/')) router.replace(`/subjects/${topic.subject_id}/topics/${topic.id}`);
  }, [topic, pathname, router]);
  const { data: subjects = [] } = useSubjects();
  const { data: allTopics = [] } = useTopics();
  const { data: subjectTopics = [] } = useTopicsBySubject(
    topic?.subject_id || null,
  );
  const { data: topicFiles = [] } = useTopicFilesByTopic(id);

  const { updateTopic, isPending: isSaving } = useTopicUpdate();
  const deleteTopicMutation = useDeleteTopic();
  const { toast } = useToast();

  const form = useForm<FormData>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: "",
      subject_id: "",
      parent_id: "none",
    },
  });

  useEffect(() => {
    if (topic) {
      if (subjectId && topic.subject_id !== subjectId) {
        router.replace(`/subjects/${topic.subject_id}/topics/${id}`);
      }
      form.reset({
        name: topic.name,
        subject_id: topic.subject_id,
        parent_id: topic.parent_id || "none",
      });
    }
  }, [topic, form, subjectId, router, id]);

  const handleEdit = () => {
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    if (topic) {
      form.reset({
        name: topic.name,
        subject_id: topic.subject_id,
        parent_id: topic.parent_id || "none",
      });
    }
    setReorderedChildren([]);
    setReorderedFiles([]);
    setSolutionLinks([]);
    setSolutionUnlinks([]);
    setIsEditing(false);
  };

  const handleTopicReorder = (
    updates: Array<{ id: string; index: number }>,
  ) => {
    setReorderedChildren(updates);
  };

  const onSubmit = async (values: FormData) => {
    if (!topic) return;

    const result = await updateTopic({
      topicId: id,
      currentTopic: topic,
      formData: {
        name: values.name,
        subject_id: values.subject_id,
        parent_id:
          values.parent_id === "none" ? null : values.parent_id || null,
      },
      reorderedChildren,
      reorderedFiles,
      solutionLinks,
      solutionUnlinks,
      currentTopicFiles: topicFiles,
    });

    if (result.success) {
      setReorderedChildren([]);
      setReorderedFiles([]);
      setSolutionLinks([]);
      setSolutionUnlinks([]);
      setIsEditing(false);
    }
  };

  const handleDelete = async () => {
    if (!id) return;

    try {
      await deleteTopicMutation.mutateAsync(id);

      toast({
        title: "Topic deleted",
        description: "Topic has been deleted successfully.",
      });

      setShowDeleteDialog(false);
      // Redirect to subject topics page
      if (topic?.subject_id) {
        router.push(`/subjects/${topic.subject_id}/topics`);
      } else {
        router.push("/subjects");
      }
    } catch (error) {
      console.error("Failed to delete topic:", error);
      toast({
        title: "Delete failed",
        description: "There was an error deleting the topic. Please try again.",
        variant: "destructive",
      });
    }
  };

  // Get children topics
  const childrenTopics = subjectTopics.filter((t) => t.parent_id === id);

  // Get available parent topics (exclude self and descendants)
  const availableParents = subjectTopics.filter(
    (t) => t.id !== id && t.parent_id !== id,
  );

  const subject = subjects.find((s) => s.id === topic?.subject_id);

  if (isLoading) {
    return <AdminLoadingSkeleton variant="card" />;
  }

  if (error || !topic) {
    return (
      <div className="px-4 pb-4 [--detail-page-gutter:1rem]">
        <div className="flex items-center gap-2 mb-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => {
              if (topic?.subject_id) {
                router.push(`/subjects/${topic.subject_id}/topics`);
              } else {
                router.push("/subjects");
              }
            }}
            className="border"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h1 className="text-3xl font-bold tracking-tight">
            {error ? "Error Loading Topic" : "Topic Not Found"}
          </h1>
        </div>
        {error && (
          <div className="py-6 text-center text-destructive">
            <AlertTriangle className="h-6 w-6 mx-auto mb-2" />
            <p>Failed to load topic</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={isEditing ? "px-4 min-h-full flex flex-col [--detail-page-gutter:1rem]" : "px-4 pb-4 [--detail-page-gutter:1rem]"}>
      {/* Header */}
      <div className={insetAdminPageHeaderClass} data-admin-page-header>
        <PrimaryEntityBreadcrumb />
        <ActionsMenu
          type="topic"
          entityId={id}
          copyTagDisplayText={`${topic.code} ${topic.name}`.trim()}
          onEdit={handleEdit}
          onDelete={() => setShowDeleteDialog(true)}
        />
      </div>

      <div
        className={isEditing ? "space-y-6 flex flex-1 flex-col" : "space-y-6"}
      >
        {isEditing ? (
          <form
            className="flex flex-1 flex-col"
            onSubmit={form.handleSubmit(onSubmit)}
          >
            <div className="grid gap-4 py-4">
              <div className="grid grid-cols-4 items-center gap-4">
                <Label htmlFor="name" className="text-right">
                  Name
                </Label>
                <Input
                  id="name"
                  {...form.register("name")}
                  className="col-span-3"
                  required
                />
              </div>

              <div className="grid grid-cols-4 items-center gap-4">
                <Label htmlFor="subject_id" className="text-right">
                  Subject
                </Label>
                <div className="col-span-3">
                  <SearchableSelect<(typeof subjects)[number]>
                    items={subjects}
                    value={
                      subjects.find((s) => s.id === form.watch("subject_id")) ??
                      null
                    }
                    onValueChange={(item) =>
                      item && form.setValue("subject_id", item.id)
                    }
                    getItemLabel={(s) => s?.long_name ?? ""}
                    getItemId={(s) => s.id}
                    placeholder="Select subject"
                  />
                </div>
              </div>

              <div className="grid grid-cols-4 items-center gap-4">
                <Label htmlFor="parent_id" className="text-right">
                  Parent
                </Label>
                {(() => {
                  const parentItems = [
                    { id: "none", name: "None (root topic)" },
                    ...availableParents.map((t) => ({
                      id: t.id,
                      name: t.name,
                    })),
                  ];
                  const parentId = form.watch("parent_id") || "none";
                  const selectedParent =
                    parentItems.find((p) => p.id === parentId) ??
                    parentItems[0];
                  return (
                    <div className="col-span-3">
                      <SearchableSelect<{ id: string; name: string }>
                        items={parentItems}
                        value={selectedParent}
                        onValueChange={(item) =>
                          form.setValue("parent_id", item?.id ?? "none")
                        }
                        getItemLabel={(t) => t.name}
                        getItemId={(t) => t.id}
                        placeholder="None (root topic)"
                      />
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Child Topics Reordering */}
            {childrenTopics.length > 0 && (
              <div className="mt-6">
                <h3 className="text-lg font-semibold mb-3">Child Topics</h3>
                <p className="text-sm text-muted-foreground mb-3">
                  Drag to reorder
                </p>
                <DraggableTopicsList
                  topics={childrenTopics}
                  onReorder={handleTopicReorder}
                />
              </div>
            )}

            <div className="my-6">
              <h3 className="text-lg font-semibold mb-3">Files</h3>
              <p className="text-sm text-muted-foreground mb-3">
                Drag files to reorder or change types. Drop a file in the right
                column to link it as solutions. Save Changes to apply.
              </p>
              <fieldset
                disabled={isSaving}
                className={isSaving ? "pointer-events-none opacity-50" : ""}
              >
                <DraggableFilesList
                  files={topicFiles}
                  onReorder={(updates) => {
                    setReorderedFiles((previous) => [
                      ...previous.filter(
                        (file) =>
                          !updates.some((update) => update.id === file.id),
                      ),
                      ...updates,
                    ]);
                  }}
                  onSolutionLink={(solutionFileId, targetFileId) => {
                    setReorderedFiles((previous) =>
                      previous.filter((file) => file.id !== solutionFileId),
                    );
                    setSolutionUnlinks((previous) =>
                      previous.filter((id) => id !== solutionFileId),
                    );
                    setSolutionLinks((previous) => [
                      ...previous
                        .filter(
                          (link) => link.solutionFileId !== solutionFileId,
                        )
                        .map((link) =>
                          link.targetFileId === targetFileId
                            ? { ...link, targetFileId: null }
                            : link,
                        ),
                      { solutionFileId, targetFileId },
                    ]);
                  }}
                  onSolutionUnlink={(solutionFileId) => {
                    setSolutionLinks((previous) =>
                      previous.filter(
                        (link) => link.solutionFileId !== solutionFileId,
                      ),
                    );
                    setSolutionUnlinks((previous) =>
                      previous.includes(solutionFileId)
                        ? previous
                        : [...previous, solutionFileId],
                    );
                  }}
                />
              </fieldset>
            </div>

            <div className="sticky bottom-0 z-10 -mx-4 mt-auto flex justify-between gap-2 border-t bg-background px-4 py-4">
              <Button
                type="button"
                variant="destructive"
                onClick={() => setShowDeleteDialog(true)}
                disabled={isSaving}
              >
                <TrashIcon className="h-4 w-4 mr-2" />
                Delete
              </Button>

              <div className="flex space-x-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleCancelEdit}
                  disabled={isSaving}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={isSaving}>
                  {isSaving ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    "Save Changes"
                  )}
                </Button>
              </div>
            </div>
          </form>
        ) : (
          <>
            <div className="space-y-6">
              <PropertyForm>
                <PropertyFormRow label="Name">
                  <div>{topic.name}</div>
                </PropertyFormRow>
                <PropertyFormRow label="Subject">
                  {subject ? (
                    (() => {
                      const { style, textColorClass } =
                        getSubjectColorStyle(subject);
                      const defaultClass = !subject.color
                        ? "bg-gray-100 text-gray-800"
                        : "";
                      return (
                        <div>
                          <Badge
                            className={defaultClass || textColorClass}
                            style={style.backgroundColor ? style : undefined}
                          >
                            {subject?.long_name ?? ""}
                          </Badge>
                        </div>
                      );
                    })()
                  ) : (
                    <div>N/A</div>
                  )}
                </PropertyFormRow>
                <PropertyFormRow label="Parent">
                  <div>
                    {topic.parent_id ? (
                      <button
                        onClick={() => {
                          if (topic?.subject_id) {
                            router.push(
                              `/subjects/${topic.subject_id}/topics/${topic.parent_id}`,
                            );
                          }
                        }}
                        className="text-blue-600 hover:underline focus:outline-none focus:ring-2 focus:ring-blue-500 rounded px-1"
                      >
                        {allTopics.find((t) => t.id === topic.parent_id)
                          ?.name || "Unknown"}
                      </button>
                    ) : (
                      "None (root topic)"
                    )}
                  </div>
                </PropertyFormRow>
              </PropertyForm>

              <Separator className="my-4" />

              {/* Subtopics Section */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-lg font-semibold">Subtopics</h3>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setIsAddTopicModalOpen(true);
                      setAddTopicParentId(id);
                    }}
                  >
                    <Plus className="h-4 w-4 mr-2" />
                    Add Subtopic
                  </Button>
                </div>

                {childrenTopics.length > 0 ? (
                  <div className="space-y-1">
                    {buildTopicTree(subjectTopics, id).map((childTopic) => (
                      <TopicNode
                        key={childTopic.id}
                        topic={childTopic}
                        allTopics={subjectTopics}
                        level={0}
                        showAddTopic={false}
                        onTopicClick={(topicId) => {
                          if (topic?.subject_id) {
                            router.push(
                              `/subjects/${topic.subject_id}/topics/${topicId}`,
                            );
                          }
                        }}
                        searchQuery=""
                      />
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">No subtopics</p>
                )}
              </div>

              <Separator className="my-4" />

              {/* Files Section */}
              <div id="topic-files">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-lg font-semibold">Files</h3>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setIsAddResourceModalOpen(true);
                    }}
                  >
                    <Plus className="h-4 w-4 mr-2" />
                    Add File
                  </Button>
                </div>
                {topicFiles.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No files attached to this topic
                  </p>
                ) : (
                  <TopicFilesList
                    files={topicFiles}
                    topicName={topic.name}
                    onEdit={(fileId) => {
                      setEditingFileId(fileId);
                      setIsEditFileModalOpen(true);
                    }}
                  />
                )}
                <WorkspaceTopicFiles topicId={id} subjectId={topic.subject_id} />
              </div>

              <Separator className="my-4" />

              <FlashcardManager topicId={id} />

              <Separator className="my-4" />


            </div>


          </>
        )}
      </div>

      {/* Confirmation dialog for delete */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete topic and all subtopics?</AlertDialogTitle>
            <AlertDialogDescription>
              <RetainedDeletionMessage kind="Topic" name={topic?.name} />
              {" "}All subtopics at every level will also be hidden, along with their resources. Their records and history will be retained. Restoring this topic does not automatically restore its subtopics.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteTopicMutation.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={deleteTopicMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteTopicMutation.isPending ? "Deleting..." : "Delete Topic"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Add Topic Modal */}
      <AddTopicModal
        isOpen={isAddTopicModalOpen}
        onClose={() => {
          setIsAddTopicModalOpen(false);
        }}
        preselectedSubjectId={topic?.subject_id}
        preselectedParentId={addTopicParentId}
        onTopicAdded={() => {}}
      />

      {/* Add Resource Modal */}
      <AddResourceFileModal
        isOpen={isAddResourceModalOpen}
        onClose={() => {
          setIsAddResourceModalOpen(false);
        }}
        preselectedSubjectId={topic?.subject_id}
        preselectedTopicId={id}
        onResourceAdded={() => {}}
      />

      {/* Edit File Modal */}
      {editingFileId && topic && (
        <EditTopicFileModal
          isOpen={isEditFileModalOpen}
          onClose={() => {
            setIsEditFileModalOpen(false);
            setEditingFileId(null);
          }}
          topicFileId={editingFileId}
          currentTopicId={topic.id}
          currentSubjectId={topic.subject_id}
        />
      )}
    </div>
  );
}
