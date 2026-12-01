'use client';

import { validateOptionalPhoneE164 } from '@altitutor/ui/lib/phone';
import { EmailInput } from '@/shared/components/EmailInput';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from "@altitutor/ui";
import { Input } from "@altitutor/ui";
import { Label } from "@altitutor/ui";
import { SearchableSelect } from "@altitutor/ui";
import { Checkbox } from "@altitutor/ui";
import { PhoneInput } from "@altitutor/ui";
import { useToast } from "@altitutor/ui";
import { SubjectSearchPopover } from "@/features/subjects/components/SubjectSearchPopover";
import { Badge } from "@altitutor/ui";
import { useCreateStudent } from '../hooks/useStudentsQuery';
import { studentsApi, linkStudentParents } from '../api';
import { useForm, Controller, SubmitHandler, type FieldValues, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Loader2, AlertTriangle, Plus, X } from 'lucide-react';
import type { Tables, TablesInsert } from '@altitutor/shared';
import { useQueryClient } from '@tanstack/react-query';
import { showEntityCreatedToast } from '@/shared/utils';
import { AdminDialogShell } from '@/shared/components/dialog-shell';
import { StudentParentsEditor } from './StudentParentsEditor';
import { splitStudentParentDrafts } from '../utils/studentParentDrafts';

interface AddStudentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStudentAdded: (person?: { id: string }) => void;
  bookingIntake?: boolean;
  initialPhone?: string | null;
  initialEmail?: string | null;
  initialParentPhone?: string | null;
}

const phoneSchema = z.string().nullish().transform((value, ctx) => {
  const result = validateOptionalPhoneE164(value ?? undefined);
  if (result.error) { ctx.addIssue({code: 'custom', message: result.error}); return z.NEVER; }
  return result.phone;
});

// Schema for form validation
const formSchema = z.object({
  firstName: z.string().min(1, 'First name is required'),
  lastName: z.string().optional().or(z.literal('')),
  studentEmail: z.string().email('Invalid email address').optional().or(z.literal('')),
  studentPhone: phoneSchema,
  birthday: z
    .union([
      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date'),
      z.literal(''),
      z.null(),
    ])
    .optional()
    .nullable(),
  school: z.string().optional(),
  curriculum: z.enum(['SACE', 'IB', 'PRESACE', 'PRIMARY', 'MEDICINE']).optional().nullable(),
  yearLevel: z.union([
    z.number().int().min(1).max(12),
    z.string().regex(/^\d+$/).transform(Number),
    z.literal('').transform(() => null),
    z.null()
  ]).optional().nullable(),
  status: z.enum(['TRIAL', 'ACTIVE', 'INACTIVE', 'DISCONTINUED']),
  
  // Availability checkboxes - required values in schema
  availability_monday: z.boolean(),
  availability_tuesday: z.boolean(),
  availability_wednesday: z.boolean(),
  availability_thursday: z.boolean(),
  availability_friday: z.boolean(),
  availability_saturday_am: z.boolean(),
  availability_saturday_pm: z.boolean(),
  availability_sunday_am: z.boolean(),
  availability_sunday_pm: z.boolean(),
  // Optional parents: link existing and/or add new
  parents: z.array(z.object({
    existing_id: z.string().guid('Invalid uuid').optional(),
    first_name: z.string().optional().or(z.literal('')),
    last_name: z.string().optional().or(z.literal('')),
    email: z.string().email('Invalid email address').optional().or(z.literal('')),
    phone: phoneSchema,
  })).optional().default([]),
});

type FormData = z.infer<typeof formSchema>;

export function AddStudentModal({ isOpen, onClose, onStudentAdded, initialPhone, initialEmail, initialParentPhone, bookingIntake = false }: AddStudentModalProps) {
  const { toast } = useToast();
  const router = useRouter();
  const queryClient = useQueryClient();
  const createStudentMutation = useCreateStudent();
  const intakeId = useRef<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedSubjects, setSelectedSubjects] = useState<Tables<'subjects'>[]>([]);

  const { 
    control, 
    register, 
    handleSubmit, 
    reset,
    setValue,
    watch,
    formState: { errors } 
  } = useForm<FormData>({
    resolver: zodResolver(formSchema) as Resolver<FormData>,
    defaultValues: {
      firstName: '',
      lastName: '',
      studentEmail: '',
      studentPhone: '',
      birthday: '',
      school: '',
      curriculum: null,
      yearLevel: null,
      status: 'TRIAL',
      availability_monday: false,
      availability_tuesday: false,
      availability_wednesday: false,
      availability_thursday: false,
      availability_friday: false,
      availability_saturday_am: false,
      availability_saturday_pm: false,
      availability_sunday_am: false,
      availability_sunday_pm: false,
      parents: [],
    }
  });

  const parents = watch('parents') ?? [];

  useEffect(() => {
    if (!isOpen) return;
    setValue('studentPhone', initialPhone || '');
    setValue('studentEmail', initialEmail || '');
    if (initialParentPhone) setValue('parents', [{ first_name: '', last_name: '', phone: initialParentPhone }]);
  }, [initialEmail, initialPhone, initialParentPhone, isOpen, setValue]);

  const onSubmit: SubmitHandler<FormData> = async (formData: FormData) => {
    setIsSubmitting(true);
    setErrorMessage(null);
    
    try {
      if (bookingIntake && !intakeId.current) intakeId.current = crypto.randomUUID();
      const studentData: TablesInsert<'students'> = {
        id: intakeId.current ?? crypto.randomUUID(),
        first_name: formData.firstName,
        last_name: formData.lastName?.trim() || '',
        email: formData.studentEmail || null,
        phone: formData.studentPhone || null,
        birthday: formData.birthday || null,
        school: formData.school || null,
        curriculum: formData.curriculum || null,
        year_level: formData.yearLevel ?? null,
        status: formData.status,
        availability_monday: formData.availability_monday,
        availability_tuesday: formData.availability_tuesday,
        availability_wednesday: formData.availability_wednesday,
        availability_thursday: formData.availability_thursday,
        availability_friday: formData.availability_friday,
        availability_saturday_am: formData.availability_saturday_am,
        availability_saturday_pm: formData.availability_saturday_pm,
        availability_sunday_am: formData.availability_sunday_am,
        availability_sunday_pm: formData.availability_sunday_pm,
        created_at: null,
        created_by: null,
        invite_token: null,
        updated_at: null,
        user_id: null,
      };

      const createdStudent = bookingIntake
        ? await studentsApi.createStudentIntake(studentData, (formData.parents ?? []).map(parent => ({
          existing_id: parent.existing_id, first_name: parent.first_name || '', last_name: parent.last_name || '',
          email: parent.email || '', phone: parent.phone ?? null,
        })), selectedSubjects.map(subject => subject.id))
        : await createStudentMutation.mutateAsync(studentData);
      if (bookingIntake) {
        queryClient.invalidateQueries({queryKey: ['students']});
        queryClient.invalidateQueries({queryKey: ['students', 'all-parents']});
      }
      
      // Assign selected subjects to the student
      if (!bookingIntake && selectedSubjects.length > 0 && createdStudent) {
        try {
          await Promise.all(
            selectedSubjects.map(subject => 
              studentsApi.assignSubjectToStudent(createdStudent.id, subject.id)
            )
          );
        } catch (subjectError) {
          console.error('Failed to assign some subjects:', subjectError);
          toast({
            title: "Warning",
            description: "Student created but some subjects could not be assigned.",
            variant: "default",
          });
        }
      }

      // Link existing parents and create any new ones
      if (!bookingIntake && formData.parents && formData.parents.length > 0 && createdStudent) {
        try {
          const { existingIds, newParents } = splitStudentParentDrafts(
            formData.parents.map((parent) => ({
              existing_id: parent.existing_id,
              first_name: parent.first_name || '',
              last_name: parent.last_name || '',
              email: parent.email || '',
              phone: parent.phone ?? null,
            }))
          );
          await linkStudentParents({
            studentId: createdStudent.id,
            existingParentIds: existingIds,
            newParents,
          });
          queryClient.invalidateQueries({ queryKey: ['students', 'all-parents'] });
        } catch (parentError) {
          console.error('Failed to create/assign some parents:', parentError);
          toast({
            title: "Warning",
            description: "Student created but some parents could not be added.",
            variant: "default",
          });
        }
      }
      
      if (createdStudent) {
        showEntityCreatedToast({
          toast,
          router,
          entityType: 'student',
          entityId: createdStudent.id,
          message: 'Student added successfully.',
        });
      } else {
        toast({
          title: "Success",
          description: "Student added successfully.",
        });
      }
      
      // Reset form and close modal
      reset();
      intakeId.current = null;
      setSelectedSubjects([]);
      onStudentAdded(createdStudent ?? undefined);
      onClose();
    } catch (error) {
      console.error('Error adding student:', error);
      
      let errorMsg = 'An unknown error occurred';
      if (error instanceof Error) {
        errorMsg = error.message;
      }
      
      setErrorMessage(errorMsg);
      
      toast({
        title: "Error",
        description: errorMsg,
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCloseModal = () => {
    if (!isSubmitting) {
      reset();
      intakeId.current = null;
      setErrorMessage(null);
      setSelectedSubjects([]);
      onClose();
    }
  };

  const handleAddSubject = (subject: Tables<'subjects'>) => {
    if (!selectedSubjects.some(s => s.id === subject.id)) {
      setSelectedSubjects(prev => [...prev, subject]);
    }
  };

  const handleRemoveSubject = (subjectId: string) => {
    setSelectedSubjects(prev => prev.filter(s => s.id !== subjectId));
  };

  return (
    <AdminDialogShell
        fillHeight
      open={isOpen}
      onClose={handleCloseModal}
      title="Add New Student"
      subtitle="Enter the student's information below to add them to the system."
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            onClick={handleCloseModal}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="add-student-form"
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Adding...
              </>
            ) : (
              'Add Student'
            )}
          </Button>
        </>
      }
    >
        {errorMessage && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-md flex items-start gap-2">
            <AlertTriangle className="h-5 w-5 text-red-500 mt-0.5" />
            <div className="text-sm text-red-600">{errorMessage}</div>
          </div>
        )}
        
        <form id="add-student-form" onSubmit={handleSubmit(onSubmit as SubmitHandler<FieldValues>)} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="firstName">First Name *</Label>
              <Input 
                id="firstName" 
                {...register('firstName')} 
                disabled={isSubmitting} 
              />
              {errors.firstName && (
                <p className="text-sm text-red-500">{errors.firstName.message}</p>
              )}
            </div>
            
            <div className="space-y-2">
              <Label htmlFor="lastName">Last Name</Label>
              <Input 
                id="lastName" 
                {...register('lastName')} 
                disabled={isSubmitting} 
              />
              {errors.lastName && (
                <p className="text-sm text-red-500">{errors.lastName.message}</p>
              )}
            </div>
          </div>
          
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="studentEmail">Student Email</Label>
              <EmailInput
                id="studentEmail" 
                type="email" 
                {...register('studentEmail')} 
                disabled={isSubmitting} 
              />
              {errors.studentEmail && (
                <p className="text-sm text-red-500">{errors.studentEmail.message}</p>
              )}
            </div>
            
            <div className="space-y-2">
              <Label htmlFor="studentPhone">Student Phone</Label>
              <Controller
                control={control}
                name="studentPhone"
                render={({ field }) => (
                  <PhoneInput
                    value={field.value || ''}
                    onChange={field.onChange}
                    disabled={isSubmitting}
                    error={errors.studentPhone?.message}
                  />
                )}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="birthday">Birthday</Label>
            <Input
              id="birthday"
              type="date"
              {...register('birthday')}
              max={new Date().toISOString().slice(0, 10)}
              disabled={isSubmitting}
            />
            {errors.birthday && (
              <p className="text-sm text-red-500">{errors.birthday.message}</p>
            )}
          </div>
          
          <div className="grid grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label htmlFor="school">School</Label>
              <Input 
                id="school" 
                {...register('school')} 
                disabled={isSubmitting} 
              />
            </div>
            
            <div className="space-y-2">
              <Label htmlFor="curriculum">Curriculum</Label>
              <Controller
                control={control}
                name="curriculum"
                render={({ field }) => {
                  const CURRICULUM_OPTIONS = [
                    { value: 'SACE' as const, label: 'SACE' },
                    { value: 'IB' as const, label: 'IB' },
                    { value: 'PRESACE' as const, label: 'PRESACE' },
                    { value: 'PRIMARY' as const, label: 'Primary' },
                    { value: 'MEDICINE' as const, label: 'Medicine' },
                  ];
                  const selected = CURRICULUM_OPTIONS.find((o) => o.value === field.value) ?? null;
                  return (
                    <SearchableSelect<typeof CURRICULUM_OPTIONS[number]>
                      items={CURRICULUM_OPTIONS}
                      value={selected}
                      onValueChange={(item) => field.onChange(item?.value)}
                      getItemLabel={(o) => o.label}
                      getItemId={(o) => o.value}
                      placeholder="Select curriculum"
                      disabled={isSubmitting}
                      fullWidth
                      contentWidth="var(--radix-popover-trigger-width)"
                    />
                  );
                }}
              />
            </div>
            
            <div className="space-y-2">
              <Label htmlFor="yearLevel">Year Level</Label>
              <Controller
                control={control}
                name="yearLevel"
                render={({ field }) => (
                  <Input
                    id="yearLevel"
                    type="number"
                    min="1"
                    max="12"
                    value={field.value ?? ''}
                    onChange={(e) => {
                      const value = e.target.value;
                      field.onChange(value === '' || value === null || value === undefined ? null : parseInt(value, 10));
                    }}
                    disabled={isSubmitting}
                  />
                )}
              />
            </div>
          </div>
          
          <div className="space-y-2">
            <Label htmlFor="status">Status</Label>
            <Controller
              control={control}
              name="status"
              render={({ field }) => {
                const STATUS_OPTIONS = [
                  { value: 'TRIAL' as const, label: 'Trial' },
                  { value: 'ACTIVE' as const, label: 'Active' },
                  { value: 'INACTIVE' as const, label: 'Inactive' },
                  { value: 'DISCONTINUED' as const, label: 'Discontinued' },
                ];
                const selected = STATUS_OPTIONS.find((o) => o.value === field.value) ?? null;
                return (
                  <SearchableSelect<typeof STATUS_OPTIONS[number]>
                    items={STATUS_OPTIONS}
                    value={selected}
                    onValueChange={(item) => field.onChange(item?.value)}
                    getItemLabel={(o) => o.label}
                    getItemId={(o) => o.value}
                    placeholder="Select status"
                    disabled={isSubmitting}
                    fullWidth
                    contentWidth="var(--radix-popover-trigger-width)"
                  />
                );
              }}
            />
            {errors.status && (
              <p className="text-sm text-red-500">{errors.status.message}</p>
            )}
          </div>
          
          <div className="space-y-2">
            <Label>Subjects</Label>
            <div className="space-y-2">
              {selectedSubjects.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {selectedSubjects.map((subject) => (
                    <Badge
                      key={subject.id}
                      variant="secondary"
                      className="flex items-center gap-1 pr-1"
                    >
                      <span>{(subject?.long_name ?? '')}</span>
                      <button
                        type="button"
                        className="ml-1 rounded-full hover:bg-black/20 p-0.5 flex items-center justify-center"
                        onClick={() => handleRemoveSubject(subject.id)}
                        disabled={isSubmitting}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}
              <SubjectSearchPopover
                selectedSubjects={selectedSubjects}
                onSelectSubject={handleAddSubject}
                trigger={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="flex items-center gap-2"
                    disabled={isSubmitting}
                  >
                    <Plus className="h-4 w-4" />
                    <span>Add Subject</span>
                  </Button>
                }
                align="start"
              />
            </div>
          </div>

          <StudentParentsEditor
            errors={parents.map((_, index) => ({email: errors.parents?.[index]?.email?.message, phone: errors.parents?.[index]?.phone?.message}))}
            value={parents.map((parent) => ({
              existing_id: parent.existing_id,
              first_name: parent.first_name || '',
              last_name: parent.last_name || '',
              email: parent.email || '',
              phone: parent.phone ?? null,
            }))}
            onChange={(next) => setValue('parents', next, { shouldDirty: true, shouldValidate: true })}
            disabled={isSubmitting}
          />
          {errors.parents && (
            <p className="text-sm text-red-500">Please fix parent email or phone details.</p>
          )}
          
          <div className="space-y-2">
            <Label>Availability</Label>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex items-center space-x-2">
                <Controller
                  control={control}
                  name="availability_monday"
                  render={({ field }) => (
                    <Checkbox 
                      id="availability_monday" 
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={isSubmitting}
                    />
                  )}
                />
                <Label htmlFor="availability_monday">Monday</Label>
              </div>
              
              <div className="flex items-center space-x-2">
                <Controller
                  control={control}
                  name="availability_tuesday"
                  render={({ field }) => (
                    <Checkbox 
                      id="availability_tuesday" 
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={isSubmitting}
                    />
                  )}
                />
                <Label htmlFor="availability_tuesday">Tuesday</Label>
              </div>
              
              <div className="flex items-center space-x-2">
                <Controller
                  control={control}
                  name="availability_wednesday"
                  render={({ field }) => (
                    <Checkbox 
                      id="availability_wednesday" 
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={isSubmitting}
                    />
                  )}
                />
                <Label htmlFor="availability_wednesday">Wednesday</Label>
              </div>
              
              <div className="flex items-center space-x-2">
                <Controller
                  control={control}
                  name="availability_thursday"
                  render={({ field }) => (
                    <Checkbox 
                      id="availability_thursday" 
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={isSubmitting}
                    />
                  )}
                />
                <Label htmlFor="availability_thursday">Thursday</Label>
              </div>
              
              <div className="flex items-center space-x-2">
                <Controller
                  control={control}
                  name="availability_friday"
                  render={({ field }) => (
                    <Checkbox 
                      id="availability_friday" 
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={isSubmitting}
                    />
                  )}
                />
                <Label htmlFor="availability_friday">Friday</Label>
              </div>
              
              <div className="flex items-center space-x-2">
                <Controller
                  control={control}
                  name="availability_saturday_am"
                  render={({ field }) => (
                    <Checkbox 
                      id="availability_saturday_am" 
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={isSubmitting}
                    />
                  )}
                />
                <Label htmlFor="availability_saturday_am">Saturday AM</Label>
              </div>
              
              <div className="flex items-center space-x-2">
                <Controller
                  control={control}
                  name="availability_saturday_pm"
                  render={({ field }) => (
                    <Checkbox 
                      id="availability_saturday_pm" 
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={isSubmitting}
                    />
                  )}
                />
                <Label htmlFor="availability_saturday_pm">Saturday PM</Label>
              </div>
              
              <div className="flex items-center space-x-2">
                <Controller
                  control={control}
                  name="availability_sunday_am"
                  render={({ field }) => (
                    <Checkbox 
                      id="availability_sunday_am" 
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={isSubmitting}
                    />
                  )}
                />
                <Label htmlFor="availability_sunday_am">Sunday AM</Label>
              </div>
              
              <div className="flex items-center space-x-2">
                <Controller
                  control={control}
                  name="availability_sunday_pm"
                  render={({ field }) => (
                    <Checkbox 
                      id="availability_sunday_pm" 
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={isSubmitting}
                    />
                  )}
                />
                <Label htmlFor="availability_sunday_pm">Sunday PM</Label>
              </div>
            </div>
          </div>
        </form>
    </AdminDialogShell>
  );
}
