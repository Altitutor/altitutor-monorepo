'use client';
import { RetainedDeletionMessage } from "@/shared/components/RetainedDeletionMessage";

import { PrimaryEntityBreadcrumb } from '@/shared/components/PrimaryEntityBreadcrumb';
import { insetAdminPageHeaderClass } from "@/shared/components/adminPageHeaderStyle";

import { useQueryClient } from '@tanstack/react-query';
import { subjectsKeys, useSubjects } from '@/features/subjects/hooks/useSubjectsQuery';
import { useState, useEffect, use } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, Label, SearchableSelectFieldTrigger } from "@altitutor/ui";
import {
  AlertTriangle,
  Loader2,
  Pencil,
  Trash2,
  ArrowLeft, Plus
} from 'lucide-react';
import { subjectsApi } from '@/features/subjects/api';
import type { Tables, TablesUpdate } from '@altitutor/shared';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@altitutor/ui";
import { Input } from "@altitutor/ui";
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
  AlertDialogTrigger,
} from "@altitutor/ui";
import { SubjectCurriculumBadge, SubjectDisciplineBadge } from "@altitutor/ui";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useToast } from "@altitutor/ui";
import { Separator } from "@altitutor/ui";
import { TopicsHierarchy, AddTopicModal, DraggableTopicsList } from '@/features/topics';
import { useTopics, useRootTopics, useUpdateTopicIndices } from '@/features/topics/hooks';
import { ActionsMenu } from '@/shared/components/ActionsMenu';
import { useSubjectActions } from '@/features/subjects/hooks/useSubjectActions';
import { AdminLoadingSkeleton } from '@/shared/components';
import { PropertyForm, PropertyFormRow } from '@/shared/components/PropertyForm';

import { SubjectImageField } from '@/features/subjects/components/SubjectImageField';

const CURRICULUM_OPTIONS: { id: string; label: string }[] = [
  { id: 'SACE', label: 'SACE' },
  { id: 'IB', label: 'IB' },
  { id: 'PRESACE', label: 'PRESACE' },
  { id: 'PRIMARY', label: 'PRIMARY' },
  { id: 'MEDICINE', label: 'MEDICINE' },
];

const DISCIPLINE_OPTIONS: { id: string; label: string }[] = [
  { id: 'MATHEMATICS', label: 'MATHEMATICS' },
  { id: 'SCIENCE', label: 'SCIENCE' },
  { id: 'HUMANITIES', label: 'HUMANITIES' },
  { id: 'ENGLISH', label: 'ENGLISH' },
  { id: 'ART', label: 'ART' },
  { id: 'LANGUAGE', label: 'LANGUAGE' },
  { id: 'MEDICINE', label: 'MEDICINE' },
];

const formSchema = z.object({
  name: z.string().min(1, "Subject name is required"),
  prerequisite_subject_id: z.guid().nullable(),
  year_level: z.coerce.number<number>().int().min(1).max(12).nullable(),
  curriculum: z.enum(['SACE','IB','PRESACE','PRIMARY','MEDICINE']).nullable(),
  discipline: z.enum(['MATHEMATICS','SCIENCE','HUMANITIES','ENGLISH','ART','LANGUAGE','MEDICINE']).nullable(),
  level: z.string().nullable(),
  show_on_marketing_profiles: z.boolean(),
  color: z.union([
    z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Color must be a valid hex code (e.g., #FF5733)"),
    z.literal(''),
    z.null(),
  ]).transform((val) => val === '' ? null : val).nullable(),
});

export default function SubjectDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const { id } = params;
  const router = useRouter();
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState<Tables<'subjects'> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const { toast } = useToast();

  // Topics modals state
  const [isAddTopicModalOpen, setIsAddTopicModalOpen] = useState(false);
  const [addTopicParentId, setAddTopicParentId] = useState<string | undefined>(undefined);

  const [reorderedTopics, setReorderedTopics] = useState<Array<{ id: string; index: number }>>([]);
  const { data: subjectOptions = [] } = useSubjects();
  const prerequisites = subjectOptions.filter((option) =>
    option.id !== id && (!option.deleted_at || option.id === subject?.prerequisite_subject_id),
  );
  const prerequisite = subjectOptions.find((option) => option.id === subject?.prerequisite_subject_id);
  const { data: rootTopics = [] } = useRootTopics(id);
  const updateIndicesMutation = useUpdateTopicIndices();
  const { data: allTopics = [], refetch: refetchTopics } = useTopics();

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: "",
      year_level: null,
      prerequisite_subject_id: null,
      curriculum: null,
      discipline: null,
      level: null,
      show_on_marketing_profiles: true,
      color: null,
    },
  });

  useEffect(() => {
    if (id) {
      loadSubject(id);
    }
  }, [id]);

  useEffect(() => {
    if (subject) {
      form.reset({
        name: subject.name,
        year_level: subject.year_level,
        prerequisite_subject_id: subject.prerequisite_subject_id ?? null,
        curriculum: subject.curriculum as 'SACE' | 'IB' | 'PRESACE' | 'PRIMARY' | 'MEDICINE' | null,
        discipline: subject.discipline as 'MATHEMATICS' | 'SCIENCE' | 'HUMANITIES' | 'ENGLISH' | 'ART' | 'LANGUAGE' | 'MEDICINE' | null,
        level: subject.level,
        show_on_marketing_profiles: subject.show_on_marketing_profiles,
        color: subject.color || null,
      });
    }
  }, [subject, form]);

  const loadSubject = async (subjectId: string) => {
    try {
      setLoading(true);
      setError(null);
      const data = await subjectsApi.getSubject(subjectId);
      if (data) {
        setSubject(data);
      } else {
        setError('Subject not found.');
      }
    } catch (err) {
      console.error('Failed to load subject:', err);
      setError('Failed to load subject details.');
    } finally {
      setLoading(false);
    }
  };

  const handleEditClick = () => {
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    if (subject) {
      form.reset({
        name: subject.name,
        year_level: subject.year_level,
        prerequisite_subject_id: subject.prerequisite_subject_id ?? null,
        curriculum: subject.curriculum,
        discipline: subject.discipline,
        level: subject.level,
        show_on_marketing_profiles: subject.show_on_marketing_profiles,
        color: subject.color || null,
      });
    }
    setReorderedTopics([]);
    setIsEditing(false);
  };

  const onSubmit = async (values: z.infer<typeof formSchema>) => {
    if (!subject) return;

    try {
      setLoading(true);
      const updatedData: TablesUpdate<'subjects'> = {
        name: values.name,
        year_level: values.year_level,
        prerequisite_subject_id: values.prerequisite_subject_id,
        curriculum: values.curriculum as 'SACE' | 'IB' | 'PRESACE' | 'PRIMARY' | 'MEDICINE' | null,
        discipline: values.discipline as 'MATHEMATICS' | 'SCIENCE' | 'HUMANITIES' | 'ENGLISH' | 'ART' | 'LANGUAGE' | 'MEDICINE' | null,
        level: values.level,
        show_on_marketing_profiles: values.show_on_marketing_profiles,
        color: values.color || null,
      };

      const updated = await subjectsApi.updateSubject(subject.id, updatedData);

      if (reorderedTopics.length > 0) {
        await updateIndicesMutation.mutateAsync(reorderedTopics);
        setReorderedTopics([]);
      }
      setSubject(updated);
      void queryClient.invalidateQueries({ queryKey: subjectsKeys.all });
      setIsEditing(false);

      toast({
        title: "Subject updated",
        description: `${updated.name} has been updated successfully.`,
      });
    } catch (err) {
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === '23514'
        && 'message' in err && typeof err.message === 'string' && err.message.includes('prerequisite')) {
        form.setError('prerequisite_subject_id', { message: 'Choose a prerequisite that does not form a cycle.' });
        return;
      }
      console.error('Failed to update subject:', err);
      toast({
        title: "Update failed",
        description: "There was an error updating the subject. Please try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteSubject = async () => {
    if (!subject) return;

    try {
      setIsDeleting(true);
      await subjectsApi.deleteSubject(subject.id);

      toast({
        title: "Subject deleted",
        description: `${subject.name} has been deleted successfully.`,
      });

      setDeleteConfirmText('');
      setIsDeleteDialogOpen(false);
      router.push('/subjects');
    } catch (err) {
      console.error('Failed to delete subject:', err);
      toast({
        title: "Delete failed",
        description: "There was an error deleting the subject. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  // Centralized action handlers
  const subjectActions = useSubjectActions({
    subjectId: id,
    onEdit: handleEditClick,
    onDelete: () => setIsDeleteDialogOpen(true),
  });

  if (loading && !subject) {
    return <AdminLoadingSkeleton />;
  }

  if (error || !subject) {
    return (
      <div className="p-4">
        <div className="flex items-center gap-2 mb-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => router.push('/subjects')}
            className="border"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h1 className="text-3xl font-bold tracking-tight">
            {error || 'Subject Not Found'}
          </h1>
        </div>
        {error && (
          <div className="flex flex-col items-center py-8 text-center">
            <AlertTriangle className="h-12 w-12 text-destructive mb-4" />
            <p className="text-muted-foreground">{error}</p>
            <Button
              variant="outline"
              className="mt-4"
              onClick={() => id && loadSubject(id)}
            >
              Try Again
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="px-4 pb-4">
      {/* Header */}
      <div className={insetAdminPageHeaderClass} data-admin-page-header>
        <PrimaryEntityBreadcrumb />


        {subject && !isEditing && (
          <ActionsMenu
            type="subject"
            entityId={subject.id}
            copyTagDisplayText={subject.short_name || subject.name || subject.id}
            {...subjectActions}
          />
        )}
      </div>

      <div className="space-y-6">
        {isEditing ? (
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
              <SubjectImageField subjectId={subject.id} onImageChanged={() => void queryClient.invalidateQueries({ queryKey: subjectsKeys.all })} />
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Subject Name</FormLabel>
                    <FormControl>
                      <Input placeholder="Enter subject name" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="year_level"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Year Level</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          placeholder="Enter year level"
                          {...field}
                          onChange={e => field.onChange(e.target.value === '' ? null : parseInt(e.target.value))}
                          value={field.value === null ? '' : field.value}
                        />
                      </FormControl>
                      <FormDescription>Year level from 1-12</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="level"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Level</FormLabel>
                      <FormControl>
                        <Input placeholder="e.g. HL, SL, ADVANCED" {...field} value={field.value || ''} />
                      </FormControl>
                      <FormDescription>For IB or PRESACE subjects</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="curriculum"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Curriculum</FormLabel>
                      <FormControl>
                        <SearchableSelect<{ id: string; label: string }>
                          items={CURRICULUM_OPTIONS}
                          value={field.value ? CURRICULUM_OPTIONS.find((c) => c.id === field.value) ?? null : null}
                          onValueChange={(v) => field.onChange(v?.id ?? null)}
                          getItemId={(item) => item.id}
                          getItemLabel={(item) => item.label}
                          placeholder="Select curriculum"
                          allowClear
                          trigger={
                            <SearchableSelectFieldTrigger>
                              {field.value ? CURRICULUM_OPTIONS.find((c) => c.id === field.value)?.label ?? field.value : 'Select curriculum'}
                            </SearchableSelectFieldTrigger>
                          }
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="discipline"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Discipline</FormLabel>
                      <FormControl>
                        <SearchableSelect<{ id: string; label: string }>
                          items={DISCIPLINE_OPTIONS}
                          value={field.value ? DISCIPLINE_OPTIONS.find((d) => d.id === field.value) ?? null : null}
                          onValueChange={(v) => field.onChange(v?.id ?? null)}
                          getItemId={(item) => item.id}
                          getItemLabel={(item) => item.label}
                          placeholder="Select discipline"
                          allowClear
                          trigger={
                            <SearchableSelectFieldTrigger>
                              {field.value ? DISCIPLINE_OPTIONS.find((d) => d.id === field.value)?.label ?? field.value : 'Select discipline'}
                            </SearchableSelectFieldTrigger>
                          }
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="prerequisite_subject_id"
                render={({ field }) => {
                  const selected = prerequisites.find((option) => option.id === field.value);
                  return (
                    <FormItem>
                      <FormLabel>Prerequisite subject</FormLabel>
                      <FormControl>
                        <SearchableSelect
                          items={prerequisites}
                          value={selected ?? null}
                          onValueChange={(option) => field.onChange(option?.id ?? null)}
                          getItemId={(option) => option.id}
                          getItemLabel={(option) => option.long_name ?? option.name}
                          placeholder="Select prerequisite subject"
                          allowClear
                          trigger={
                            <SearchableSelectFieldTrigger aria-label="Prerequisite subject">
                              {selected ? selected.long_name ?? selected.name : 'Select prerequisite subject'}
                            </SearchableSelectFieldTrigger>
                          }
                        />
                      </FormControl>
                      <FormDescription>Students taking the prerequisite can be offered this subject during rollover.</FormDescription>
                      <FormMessage />
                    </FormItem>
                  );
                }}
              />

              <FormField
                control={form.control}
                name="color"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Color</FormLabel>
                    <FormControl>
                      <div className="flex items-center gap-3">
                        <Input
                          type="color"
                          {...field}
                          value={field.value || '#000000'}
                          onChange={(e) => field.onChange(e.target.value || null)}
                          className="h-10 w-20 cursor-pointer"
                        />
                        <Input
                          type="text"
                          placeholder="#000000"
                          value={field.value || ''}
                          onChange={(e) => {
                            const value = e.target.value;
                            if (value === '') {
                              field.onChange(null);
                            } else {
                              field.onChange(value);
                            }
                          }}
                          onBlur={(e) => {
                            const value = e.target.value.trim();
                            if (value === '') {
                              field.onChange(null);
                            } else if (!/^#[0-9A-Fa-f]{6}$/.test(value)) {
                              if (value.startsWith('#') && /^#[0-9A-Fa-f]{0,6}$/i.test(value)) {
                                field.onChange(value);
                              } else {
                                field.onChange(null);
                              }
                            }
                          }}
                          className="flex-1"
                        />
                      </div>
                    </FormControl>
                    <FormDescription>Hex color code (e.g., #FF5733)</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="show_on_marketing_profiles"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center gap-2">
                      <FormControl>
                        <input
                          type="checkbox"
                          name={field.name}
                          ref={field.ref}
                          checked={field.value}
                          onBlur={field.onBlur}
                          onChange={(event) => field.onChange(event.target.checked)}
                        />
                      </FormControl>
                      <FormLabel>Show on public tutor profiles</FormLabel>
                    </div>
                    <FormDescription>
                      Applies to every tutor. Changes appear after the daily website refresh,
                      or use Refresh website in a staff member’s website settings.
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <Separator className="my-6" />

                  {/* Root Topics Section - Always show in edit mode */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <Label>Root Topics</Label>
                        <p className="text-sm text-muted-foreground mt-1">
                          {rootTopics.length > 0 ? 'Drag to reorder' : 'No topics yet'}
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        type="button"
                        onClick={() => {
                          setIsAddTopicModalOpen(true);
                          setAddTopicParentId(undefined);
                        }}
                      >
                        <Plus className="h-4 w-4 mr-2" />
                        Add topic
                      </Button>
                    </div>
                    {rootTopics.length > 0 && (
                      <DraggableTopicsList
                        topics={rootTopics}
                        onReorder={(updates) => {
                          setReorderedTopics(updates);
                        }}
                      />
                    )}
                  </div>

              <div className="pt-4">
                <AlertDialog open={isDeleteDialogOpen} onOpenChange={(open) => {
                  setIsDeleteDialogOpen(open);
                  if (!open) {
                    setDeleteConfirmText('');
                  }
                }}>
                  <AlertDialogTrigger asChild>
                    <Button variant="destructive" type="button" className="flex items-center w-full">
                      <Trash2 className="mr-2 h-4 w-4" />
                      Delete Subject
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                      <AlertDialogDescription>
              <RetainedDeletionMessage kind="Subject" name={subject.name} />
            </AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="py-4">
                      <FormItem>
                        <FormLabel>
                          Type <strong>{subject.name}</strong> to confirm deletion
                        </FormLabel>
                        <FormControl>
                          <Input
                            type="text"
                            placeholder={subject.name}
                            value={deleteConfirmText}
                            onChange={(e) => setDeleteConfirmText(e.target.value)}
                            className="mt-2"
                          />
                        </FormControl>
                      </FormItem>
                    </div>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={handleDeleteSubject}
                        disabled={isDeleting || deleteConfirmText !== subject.name}
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {isDeleting ? (
                          <>
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            Deleting...
                          </>
                        ) : (
                          'Delete'
                        )}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t">
                <Button variant="outline" type="button" onClick={handleCancelEdit}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={loading}
                >
                  {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Save Changes
                </Button>
              </div>
            </form>
          </Form>
        ) : (
          <>
            <div className="space-y-6">
              <PropertyForm>
                <PropertyFormRow label="Name">
                  <div>{subject.name}</div>
                </PropertyFormRow>
                <PropertyFormRow label="Year level">
                  <div>{subject.year_level || '-'}</div>
                </PropertyFormRow>
                <PropertyFormRow label="Prerequisite subject">
                  {subject.prerequisite_subject_id ? (
                    <Link className="text-primary hover:underline" href={`/subjects/${subject.prerequisite_subject_id}`}>
                      {prerequisite?.long_name ?? prerequisite?.name ?? 'View prerequisite'}
                    </Link>
                  ) : 'None'}
                </PropertyFormRow>
                <PropertyFormRow label="Curriculum">
                  <div>
                    {subject.curriculum ? <SubjectCurriculumBadge value={subject.curriculum} /> : '-'}
                  </div>
                </PropertyFormRow>
                <PropertyFormRow label="Discipline">
                  <div>
                    {subject.discipline ? <SubjectDisciplineBadge value={subject.discipline} /> : '-'}
                  </div>
                </PropertyFormRow>
                <PropertyFormRow label="Level">
                  <div>{subject.level || '-'}</div>
                </PropertyFormRow>
                <PropertyFormRow label="Public tutor profiles">
                  <div>{subject.show_on_marketing_profiles ? 'Shown' : 'Hidden'}</div>
                </PropertyFormRow>
                <PropertyFormRow label="Color">
                  <div className="flex items-center gap-2">
                    {subject.color ? (
                      <>
                        <div
                          className="w-6 h-6 rounded border border-gray-300"
                          style={{ backgroundColor: subject.color }}
                        />
                        <span className="text-sm">{subject.color}</span>
                      </>
                    ) : (
                      '-'
                    )}
                  </div>
                </PropertyFormRow>
              </PropertyForm>

              <Separator className="my-4" />

              <div>
                <h3 className="text-lg font-semibold mb-3">Topics</h3>
                <TopicsHierarchy
                  subjectId={subject.id}
                  showAddTopic={false}
                  onTopicClick={(topicId) => {
                    router.push(`/subjects/${id}/topics/${topicId}`);
                  }}
                  onAddTopicClick={(parentId) => {
                    setAddTopicParentId(parentId);
                    setIsAddTopicModalOpen(true);
                  }}
                  allTopics={allTopics}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-4 border-t">
              <Button
                variant="outline"
                className="flex items-center"
                onClick={handleEditClick}
              >
                <Pencil className="mr-2 h-4 w-4" />
                Edit
              </Button>
            </div>
          </>
        )}
      </div>

      {/* Topics Modals */}
      <AddTopicModal
        isOpen={isAddTopicModalOpen}
        onClose={() => {
          setIsAddTopicModalOpen(false);
          refetchTopics();
        }}
        preselectedSubjectId={id}
        preselectedParentId={addTopicParentId}
        onTopicAdded={() => refetchTopics()}
      />
    </div>
  );
}
