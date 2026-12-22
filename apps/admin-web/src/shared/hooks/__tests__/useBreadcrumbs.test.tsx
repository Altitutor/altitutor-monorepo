/**
 * Tests for useBreadcrumbs hook
 * Tests breadcrumb generation from pathname
 */

import React, { ReactNode, useState } from 'react';
import { render, screen, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PrimaryEntityBreadcrumb } from "@/shared/components/PrimaryEntityBreadcrumb";
import { Breadcrumb } from "@/shared/components/Breadcrumb";
import { PanePageHeaderTarget, usePanePageHeader, type PanePageTitle } from "../usePanePageHeader";
import { foldersKeys } from "@/features/notes/api/queryKeys";
import { useBreadcrumbs, usePageBreadcrumbs } from '../useBreadcrumbs';
import { studentsApi } from '@/features/students/api';
import { staffApi } from '@/features/staff/api';
import { classesApi } from '@/features/classes/api';
import { subjectsApi } from '@/features/subjects/api';
import { topicsApi } from '@/features/topics/api';
import { usePathname } from 'next/navigation';
import type { Tables } from '@altitutor/shared';

// Mock Next.js navigation
jest.mock('next/navigation', () => ({
  usePathname: jest.fn(),
  useSearchParams: () => new URLSearchParams(),
}));

const mockUsePathname = usePathname as jest.MockedFunction<typeof usePathname>;

// Mock API modules
jest.mock('@/features/students/api', () => ({
  studentsApi: {
    getStudent: jest.fn(),
  },
}));

jest.mock('@/features/staff/api', () => ({
  staffApi: {
    getStaff: jest.fn(),
  },
}));

jest.mock('@/features/classes/api', () => ({
  classesApi: {
    getClassWithDetails: jest.fn(),
  },
}));

jest.mock('@/features/sessions/api', () => ({
  sessionsApi: {
    getSessionWithTutorLog: jest.fn(),
  },
}));

jest.mock('@/features/subjects/api', () => ({
  subjectsApi: {
    getSubject: jest.fn(),
  },
}));

jest.mock('@/features/topics/api', () => ({
  topicsApi: {
    getTopic: jest.fn(),
    getTopicsBySubject: jest.fn().mockResolvedValue([]),
  },
}));

jest.mock('@/features/tasks/api', () => ({
  tasksApi: {
    get: jest.fn(),
  },
}));

jest.mock('@/features/issues/api/issues', () => ({
  issuesApi: {
    get: jest.fn(),
  },
}));

jest.mock('@/features/projects/api/projects', () => ({
  projectsApi: {
    get: jest.fn(),
  },
}));

jest.mock('@/features/notes/api/queries', () => ({
  useNote: jest.fn(() => ({ data: undefined })),
}));

const mockStudentsApi = studentsApi as jest.Mocked<typeof studentsApi>;
const mockStaffApi = staffApi as jest.Mocked<typeof staffApi>;
const mockClassesApi = classesApi as jest.Mocked<typeof classesApi>;
const mockSubjectsApi = subjectsApi as jest.Mocked<typeof subjectsApi>;
const mockTopicsApi = topicsApi as jest.Mocked<typeof topicsApi>;

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  Wrapper.displayName = 'QueryClientWrapper';
  return Wrapper;
};

describe('useBreadcrumbs', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should return Dashboard for root path', () => {
    mockUsePathname.mockReturnValue('/dashboard');

    const { result } = renderHook(() => useBreadcrumbs(), {
      wrapper: createWrapper(),
    });

    expect(result.current).toEqual([
      { label: 'Home', href: '/dashboard' },
    ]);
  });

  it('should return Dashboard for empty path', () => {
    mockUsePathname.mockReturnValue('/');

    const { result } = renderHook(() => useBreadcrumbs(), {
      wrapper: createWrapper(),
    });

    expect(result.current).toEqual([
      { label: 'Home', href: '/dashboard' },
    ]);
  });

  it('should generate breadcrumbs for simple paths', () => {
    mockUsePathname.mockReturnValue('/students');

    const { result } = renderHook(() => useBreadcrumbs(), {
      wrapper: createWrapper(),
    });

    expect(result.current).toEqual([
      { label: 'Students', href: '/students' },
    ]);
  });

  it('should generate breadcrumbs for nested paths', () => {
    mockUsePathname.mockReturnValue('/students/staff/classes');

    const { result } = renderHook(() => useBreadcrumbs(), {
      wrapper: createWrapper(),
    });

    expect(result.current).toEqual([
      { label: 'Students', href: '/students' },
      { label: 'Staff', href: '/students/staff' },
      { label: 'Classes', href: '/students/staff/classes' },
    ]);
  });

  it('should convert kebab-case to Title Case', () => {
    mockUsePathname.mockReturnValue('/subject-overrides');

    const { result } = renderHook(() => useBreadcrumbs(), {
      wrapper: createWrapper(),
    });

    expect(result.current).toEqual([
      { label: 'Subject Overrides', href: '/subject-overrides' },
    ]);
  });

  it('should fetch and display student name for student UUID', async () => {
    const studentId = '123e4567-e89b-12d3-a456-426614174000';
    mockUsePathname.mockReturnValue(`/students/${studentId}`);

    mockStudentsApi.getStudent.mockResolvedValue({
      id: studentId,
      first_name: 'John',
      last_name: 'Doe',
      status: 'ACTIVE',
      curriculum: null,
      year_level: null,
      school: null,
      email: null,
      phone: null,
      created_at: null,
      updated_at: null,
      availability_monday: null,
      availability_tuesday: null,
      availability_wednesday: null,
      availability_thursday: null,
      availability_friday: null,
      availability_saturday_am: null,
      availability_saturday_pm: null,
      availability_sunday_am: null,
      availability_sunday_pm: null,
      user_id: null,
      invite_token: null,
    } as Tables<'students'>);

    const { result } = renderHook(() => useBreadcrumbs(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      const studentBreadcrumb = result.current.find(
        (item) => item.label === 'John Doe'
      );
      expect(studentBreadcrumb).toBeDefined();
    });

    expect(mockStudentsApi.getStudent).toHaveBeenCalledWith(studentId);
  });

  it('should fetch and display staff name for staff UUID', async () => {
    const staffId = '123e4567-e89b-12d3-a456-426614174001';
    mockUsePathname.mockReturnValue(`/staff/${staffId}`);

    mockStaffApi.getStaff.mockResolvedValue({
    deleted_at: null, deleted_by: null,
      id: staffId,
      first_name: 'Jane',
      last_name: 'Smith',
      email: 'jane@example.com',
      phone_number: null,
      role: 'TUTOR',
      status: 'ACTIVE',
      created_at: null,
      updated_at: null,
      invite_token: null,
      user_id: null,
      office_key_number: null,
      has_parking_remote: null,
      notes: null,
      availability_monday: null,
      availability_tuesday: null,
      availability_wednesday: null,
      availability_thursday: null,
      availability_friday: null,
      availability_saturday_am: null,
      availability_saturday_pm: null,
      availability_sunday_am: null,
      availability_sunday_pm: null,
      drafting_availability: null,
      trial_session_availability: null,
      subsidy_interview_availability: null,
      current_tier_number: 1,
      employment_started_at: '2024-01-01T00:00:00.000Z',
      metric_overrides: {},
      profile_bio: null,
      birthday: null,
      profile_image_file_id: null,
      child_safe_agreement_number: null,
      child_safe_policy_agreed_at: null,
      onboarding_completed_at: null,
    });

    const { result } = renderHook(() => useBreadcrumbs(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      const staffBreadcrumb = result.current.find(
        (item) => item.label === 'Jane Smith'
      );
      expect(staffBreadcrumb).toBeDefined();
    });

    expect(mockStaffApi.getStaff).toHaveBeenCalledWith(staffId);
  });

  it('should show truncated UUID while loading', () => {
    const studentId = '123e4567-e89b-12d3-a456-426614174000';
    mockUsePathname.mockReturnValue(`/students/${studentId}`);

    mockStudentsApi.getStudent.mockImplementation(
      () =>
        new Promise(() => {
          // Never resolves
        })
    );

    const { result } = renderHook(() => useBreadcrumbs(), {
      wrapper: createWrapper(),
    });

    const studentBreadcrumb = result.current.find((item) =>
      item.label.includes('...')
    );
    expect(studentBreadcrumb).toBeDefined();
    expect(studentBreadcrumb?.label).toContain('123e4567');
  });

  it('should handle invoice IDs without fetching', () => {
    const invoiceId = '123e4567-e89b-12d3-a456-426614174000';
    mockUsePathname.mockReturnValue(`/invoices/${invoiceId}`);

    const { result } = renderHook(() => useBreadcrumbs(), {
      wrapper: createWrapper(),
    });

    expect(result.current).toEqual([
      { label: 'Invoices', href: '/invoices' },
      { label: '123e4567...', href: undefined },
    ]);

    // Should not fetch invoice data
    expect(mockStudentsApi.getStudent).not.toHaveBeenCalled();
  });

  it('should handle subject and topic path', async () => {
    const subjectId = '123e4567-e89b-12d3-a456-426614174000';
    const topicId = '223e4567-e89b-12d3-a456-426614174000';
    mockUsePathname.mockReturnValue(`/subjects/${subjectId}/topics/${topicId}`);

    mockSubjectsApi.getSubject.mockResolvedValue({
    deleted_at: null, deleted_by: null,
      prerequisite_subject_id: null,
      show_on_marketing_profiles: true,
      id: subjectId,
      name: 'Mathematics',
      short_name: 'MATH',
      long_name: 'SACE 12 Mathematics',
      curriculum: 'SACE',
      discipline: 'MATHEMATICS',
      year_level: 12,
      level: null,
      color: null,
      created_at: null,
      updated_at: null,
    });

    mockTopicsApi.getTopic.mockResolvedValue({
    deleted_at: null, deleted_by: null,
      id: topicId,
      name: 'Algebra',
      code: 'ALG',
      subject_id: subjectId,
      parent_id: null,
      index: 0,
      created_at: null,
      updated_at: null,
      created_by: null,
    });

    const { result } = renderHook(() => useBreadcrumbs(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      const subjectBreadcrumb = result.current.find((item) =>
        item.label.includes('MATH')
      );
      const topicBreadcrumb = result.current.find((item) =>
        item.label.includes('ALG')
      );
      expect(subjectBreadcrumb).toMatchObject({href: `/subjects/${subjectId}`});
      expect(topicBreadcrumb).toBeDefined();
      expect(result.current.map(item => item.label)).toEqual(["Subjects", "MATH", "ALG Algebra"]);
    });
  });

  it('should handle errors gracefully when fetching entity names', async () => {
    const studentId = '123e4567-e89b-12d3-a456-426614174000';
    mockUsePathname.mockReturnValue(`/students/${studentId}`);

    mockStudentsApi.getStudent.mockRejectedValue(new Error('Not found'));

    const { result } = renderHook(() => useBreadcrumbs(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(result.current.length).toBeGreaterThan(1);
    });

    // Should show truncated UUID on error
    const studentBreadcrumb = result.current.find((item) =>
      item.label.includes('...')
    );
    expect(studentBreadcrumb).toBeDefined();
  });

  it('should handle class breadcrumbs', async () => {
    const classId = '123e4567-e89b-12d3-a456-426614174000';
    mockUsePathname.mockReturnValue(`/classes/${classId}`);

    mockClassesApi.getClassWithDetails.mockResolvedValue({
      class: {
        deleted_at: null, deleted_by: null,
        id: classId,
        subject_id: 'subject-1',
        day_of_week: 1,
        start_time: '14:00:00',
        end_time: '16:00:00',
        level: null,
        room: null,
        status: 'ACTIVE',
        billing_type: 'CLASS',
      billing_type_effective_from: '2026-01-01',
      session_type: 'CLASS',
        session_start_date: '2026-01-01',
        session_end_date: '2026-12-31',
        cohort_label: null,
        next_session_start_at: null,
        schedule_summary_long: null,
        schedule_summary_short: null,
        schedule_timezone: 'Australia/Adelaide',
        schedule_projected_on: null,
        schedule_weekdays: [],
        schedule_rows: [],
        schedule_frequency_weeks: null,
        schedule_anchor_date: null,
        created_at: null,
        updated_at: null,
        created_by: null,
        short_name: null,
        long_name: null,
      },
      subject: {
        deleted_at: null, deleted_by: null,
        prerequisite_subject_id: null,
        show_on_marketing_profiles: true,
        id: 'subject-1',
        name: 'Mathematics',
        short_name: 'MATH',
        long_name: 'SACE 12 Mathematics',
        curriculum: 'SACE',
        discipline: 'MATHEMATICS',
        year_level: 12,
        level: null,
        color: null,
        created_at: null,
        updated_at: null,
      },
      students: [],
      staff: [],
    });

    const { result } = renderHook(() => useBreadcrumbs(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      const classBreadcrumb = result.current.find((item) =>
        item.label.includes('MATH')
      );
      expect(classBreadcrumb).toBeDefined();
    });
  });
  it('links a live interview back to Sessions and omits nonexistent interview parent routes', () => {
    const id = 'd3080000-0000-4000-8000-000000000022';
    mockUsePathname.mockReturnValue(`/interviews/rounds/${id}`);
    const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
    client.setQueryData(['admin-interview-observer',id,null],{id,round:{id,name:'Evening MMI'}});
    const wrapper = ({children}:{children:ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const {result} = renderHook(() => useBreadcrumbs(),{wrapper});
    expect(result.current).toEqual([{label:'Sessions',href:'/sessions'},{label:'Evening MMI'}]);
    expect(result.current.some(item => item.href?.startsWith('/interviews'))).toBe(false);
  });

});


function ComposedHeader({ title, owner, section }: { title: string; owner: string; section?: string }) {
  const { items } = usePageBreadcrumbs({ editor: { pathname: owner, title, folderId: null, section: section ? { label: section, control: <button>{section}</button> } : undefined } });
  return <Breadcrumb items={items} />;
}

it("composes editor names and sections only for the current page", () => {
  mockUsePathname.mockReturnValue("/files/forms/example");
  const { rerender } = render(<ComposedHeader owner="/files/forms/example" title="Intake" section="Responses" />, { wrapper: createWrapper() });
  expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent("FilesIntakeResponses");
  rerender(<ComposedHeader owner="/files/forms/example" title="Renamed intake" section="Editor" />);
  expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent("FilesRenamed intakeEditor");
  mockUsePathname.mockReturnValue("/dashboard");
  rerender(<ComposedHeader owner="/files/forms/example" title="Renamed intake" section="Editor" />);
  expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent("Home");
  expect(screen.queryByRole("button", { name: "Editor" })).not.toBeInTheDocument();
});

function RegisteredHeader({ title, responses = true }: { title?: string; responses?: boolean }) {
  const [editor, setTitle] = useState<PanePageTitle | null>(null);
  const { items } = usePageBreadcrumbs({ editor });
  return <PanePageHeaderTarget.Provider value={{ setTitle, status: null }}><Breadcrumb items={items} />{title && <RegisteredEditor title={title} responses={responses} />}</PanePageHeaderTarget.Provider>;
}
const responseSection = { label: "Responses", control: <button>Responses</button> };
function RegisteredEditor({ title, responses }: { title: string; responses: boolean }) {
  return usePanePageHeader({ title, folderId: "child", section: responses ? responseSection : undefined });
}
it("renders folder ancestry with registered title and section, then clears editor metadata on exit", () => {
  mockUsePathname.mockReturnValue("/files/forms/example");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(foldersKeys.list(), [{ id: "parent", name: "Teaching", parent_id: null }, { id: "child", name: "Intake forms", parent_id: "parent" }]);
  const { rerender } = render(<RegisteredHeader />, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  expect(screen.getByRole("navigation")).toHaveTextContent("FilesForm");
  rerender(<RegisteredHeader title="Term intake" />);
  expect(screen.getByRole("navigation")).toHaveTextContent("FilesTeachingIntake formsTerm intakeResponses");
  expect(screen.getByRole("navigation")).toHaveAttribute("data-pane-title", "Responses");
  expect(screen.getByRole("link", { name: "Teaching" })).toHaveAttribute("href", "/files/folders/parent");
  rerender(<RegisteredHeader title="Renamed intake" />);
  expect(screen.getByRole("navigation")).toHaveTextContent("Renamed intakeResponses");
  rerender(<RegisteredHeader title="Renamed intake" responses={false} />);
  expect(screen.queryByRole("button", { name: "Responses" })).not.toBeInTheDocument();
  expect(screen.getByRole("navigation")).toHaveAttribute("data-pane-title", "Renamed intake");
  rerender(<RegisteredHeader />);
  expect(screen.getByRole("navigation")).toHaveTextContent("FilesForm");
  expect(screen.queryByRole("button", { name: "Responses" })).not.toBeInTheDocument();
});

it("uses the current record label while retaining its collection link", () => {
  mockUsePathname.mockReturnValue("/parents/10000000-0000-4000-8000-000000000001");
  const { rerender } = render(<PrimaryEntityBreadcrumb label="Alex Parent" />, { wrapper: createWrapper() });
  expect(screen.getByRole("navigation")).toHaveTextContent("ParentsAlex Parent");
  expect(screen.getByRole("navigation")).toHaveAttribute("data-pane-title", "Alex Parent");
  expect(screen.getByRole("link", { name: "Parents" })).toHaveAttribute("href", "/parents");
  rerender(<PrimaryEntityBreadcrumb label="Alex Renamed" />);
  expect(screen.getByRole("navigation")).toHaveTextContent("ParentsAlex Renamed");
});
