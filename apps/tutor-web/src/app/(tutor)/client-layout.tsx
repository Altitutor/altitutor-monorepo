'use client';

import { ActiveInterviewBanner } from "@/features/interviews/components/ActiveInterviewBanner";

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BookOpen,
  BrainCircuit,
  Calendar,
  ChevronDown,
  FileText,
  FileDiff,
  FileQuestion,
  FolderTree,
  GitMerge,
  Home,
  Layers,
  LayoutGrid,
  School,
  ScrollText,
  ShieldCheck,
  Settings,
  Tag,
  TrendingUp,
  Users,
  Dumbbell,
} from 'lucide-react';
import { Button, AnimatedHamburgerIcon } from '@altitutor/ui';
import { cn, navActiveStyles, navLinkActiveStyles, navLinkInactiveStyles } from '@/shared/utils';
import { ScrollArea } from '@altitutor/ui';
import { useMobileMenu } from '@/shared/contexts/MobileMenuContext';
import { useInterviewAccess } from '@/features/interviews/hooks/use-interview-access';
import { useUcatAccess } from '@/features/ucat/shared/hooks/useUcatAccess';
import { useResourceSubjectNavItems } from '@/features/resources/hooks/useResources';
import {
  getResourceSubjectNavLabel,
  isResourceSubjectNavActive,
  isResourcesNavSectionActive,
} from '@altitutor/shared';
import { getTutorResourceSubjectHref } from '@/features/resources/lib/helpers';
import type { LucideIcon } from 'lucide-react';
import { TUTOR_CONTENT_MAX, TUTOR_SHELL_PAD_X } from '@/shared/lib/tutor-layout';
import { isInterviewFullscreenPath, isUcatLiveSessionPath } from '@/shared/lib/shell-layout';
import { TutorToolbarViewsProvider } from '@/features/quick-filters/components/TutorToolbarViewsProvider';

interface SidebarNavProps extends React.HTMLAttributes<HTMLDivElement> {
  collapsed: boolean;
  onToggle: () => void;
}

type NavLink = { title: string; href: string; icon: LucideIcon };

type DropdownChild = NavLink | { type: 'heading'; title: string };

type NavItem =
  | { type?: 'link'; title: string; href: string; icon: LucideIcon }
  | { type: 'dropdown'; title: string; href: string; icon: LucideIcon; children: DropdownChild[] }
  | { type: 'heading'; title: string };

type NavLinkItem = { title: string; href: string; icon: LucideIcon };

const ucatDropdownChildren: DropdownChild[] = [
  { type: 'heading', title: 'Learn and practice' },
  { title: 'Learning modules', href: '/ucat/learning-modules', icon: BookOpen },
  { title: 'Skill trainer', href: '/ucat/skill-trainer-questions', icon: Dumbbell },
  { type: 'heading', title: 'Questions' },
  { title: 'Questions', href: '/ucat/questions', icon: FileQuestion },
  { title: 'Sets', href: '/ucat/sets', icon: Layers },
  { title: 'Mocks', href: '/ucat/mocks', icon: ScrollText },
  { type: 'heading', title: 'Session content' },
  { title: 'Lessons', href: '/ucat/lessons', icon: BookOpen },
  { type: 'heading', title: 'Students' },
  { title: 'Students', href: '/ucat/students', icon: Users },
  { title: 'Sessions', href: '/ucat/classes', icon: School },
  { type: 'heading', title: 'Settings' },
  { title: 'Reconciliation', href: '/ucat/reconciliation', icon: GitMerge },
  { title: 'Audits', href: '/ucat/audits', icon: ShieldCheck },
  { title: 'AI content changes', href: '/ucat/content-changes', icon: FileDiff },
  { title: 'Question tags', href: '/ucat/question-tags', icon: Tag },
  { title: 'Question stem categories', href: '/ucat/question-stem-categories', icon: FolderTree },
  { title: 'Sections', href: '/ucat/sections', icon: LayoutGrid },
];

const ucatDropdownHeadingClass =
  'px-2 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/75 first:pt-1';

function renderUcatDropdownChild(
  child: DropdownChild,
  childIndex: number,
  linkClassName: (href: string) => string,
  collapsed = false,
) {
  if (!('href' in child)) {
    return (
      <div
        key={`heading-${childIndex}`}
        className={cn(ucatDropdownHeadingClass, collapsed && 'px-0 text-center')}
        aria-hidden
      >
        {!collapsed ? (
          <span className="overflow-hidden whitespace-nowrap">{child.title}</span>
        ) : (
          <div className="mx-auto h-px max-w-[20px] bg-border" />
        )}
      </div>
    );
  }

  const Icon = child.icon;
  return (
    <Link
      key={child.href}
      href={child.href}
      prefetch={false}
      className={cn(linkClassName(child.href), 'flex items-center gap-2')}
    >
      <Icon className="h-4 w-4 shrink-0 opacity-80" aria-hidden />
      <span className="truncate">{child.title}</span>
    </Link>
  );
}

const settingsNavItem: NavLinkItem = { title: 'Settings', href: '/settings', icon: Settings };

function useTutorPrimaryNavItems(isUcatTutor: boolean, isInterviewTutor: boolean): NavItem[] {
  const { data: subjects } = useResourceSubjectNavItems();

  return useMemo(() => {
    const resourceChildren: DropdownChild[] = (subjects ?? []).map((subject) => ({
      title: getResourceSubjectNavLabel(subject),
      href: getTutorResourceSubjectHref(subject),
      icon: BookOpen,
    }));

    const items: NavItem[] = [
      { title: 'Dashboard', href: '/dashboard', icon: Home },
      { title: 'Classes', href: '/classes', icon: Calendar },
      { title: 'Pay tier', href: '/pay-tier', icon: TrendingUp },
      { title: 'Documentation', href: '/documentation', icon: FileText },
      {
        type: 'dropdown',
        title: 'Resources',
        href: '/resources',
        icon: BookOpen,
        children: resourceChildren,
      },
    ];

    if (isUcatTutor) {
      items.push({
        type: 'dropdown',
        title: 'UCAT',
        href: '/ucat',
        icon: BrainCircuit,
        children: ucatDropdownChildren,
      });
    }

    if (isInterviewTutor) {
      items.push({
        type: 'dropdown',
        title: 'Interviews',
        href: '/interviews',
        icon: Users,
        children: [
          { type: 'heading', title: 'Scheduling' },
          { title: 'Interview rounds', href: '/interviews/rounds', icon: Calendar },
          { title: 'Performance reviews', href: '/interviews/performance-reviews', icon: FileQuestion },
          { type: 'heading', title: 'Content' },
          { title: 'Interview bank', href: '/interviews/bank', icon: Layers },
          { title: 'Station bank', href: '/interviews/stations', icon: FileQuestion },
          { type: 'heading', title: 'Stats' },
          { title: 'Students', href: '/interviews/students', icon: Users },
          { title: 'Tutors', href: '/interviews/tutors', icon: Users },
          { type: 'heading', title: 'Settings' },
          { title: 'Station categories', href: '/interviews/station-categories', icon: FolderTree },
          { title: 'Question tags', href: '/interviews/question-tags', icon: Tag },
        ],
      });
    }

    return items;
  }, [subjects, isUcatTutor, isInterviewTutor]);
}

function getInitialOpenDropdowns(pathname: string): Record<string, boolean> {
  return {
    Resources: isResourcesNavSectionActive(pathname),
    UCAT: pathname.startsWith('/ucat'),
    Interviews: pathname.startsWith('/interviews'),
  };
}

function isDropdownParentActive(pathname: string, parentHref: string): boolean {
  if (parentHref === '/resources') {
    return isResourcesNavSectionActive(pathname);
  }
  return pathname.startsWith(parentHref);
}

function isDropdownChildActive(pathname: string, parentHref: string, childHref: string): boolean {
  if (parentHref === '/interviews') return isInterviewDropdownChildActive(pathname, childHref);
  if (parentHref === '/resources') {
    return isResourceSubjectNavActive(pathname, childHref);
  }
  if (parentHref === '/ucat') {
    return isUcatDropdownChildActive(pathname, childHref);
  }
  return isNavLinkActive(pathname, childHref);
}

function isNavLinkActive(pathname: string, href: string): boolean {
  if (pathname === href) return true;
  if (href === '/') return false;
  return pathname.startsWith(`${href}/`);
}

function isInterviewDropdownChildActive(pathname: string, href: string): boolean {
  if (href === '/interviews/bank') {
    if (pathname === '/interviews/bank' || pathname.startsWith('/interviews/bank/')) return true;
    if (
      pathname.startsWith('/interviews/stations') ||
      pathname.startsWith('/interviews/rounds') ||
      pathname.startsWith('/interviews/students') ||
      pathname.startsWith('/interviews/tutors') ||
      isNavLinkActive(pathname, '/interviews/performance-reviews') ||
      pathname.startsWith('/interviews/station-categories') ||
      pathname.startsWith('/interviews/question-tags') ||
      pathname === '/interviews'
    ) {
      return false;
    }
    return /^\/interviews\/[^/]+/.test(pathname);
  }
  return isNavLinkActive(pathname, href);
}

function isUcatDropdownChildActive(pathname: string, href: string): boolean {
  if (href === '/ucat/questions') {
    return pathname === '/ucat/questions' || pathname.startsWith('/ucat/questions/');
  }
  return isNavLinkActive(pathname, href);
}

/** Animated height for UCAT (and future) submenu — grid 0fr → 1fr */
function NavSubmenu({ open, children }: { open: boolean; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none',
        open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="ml-3 mt-1 flex flex-col gap-0.5 border-l border-black/[0.08] pl-3 dark:border-white/10">
          {children}
        </div>
      </div>
    </div>
  );
}

function renderSettingsLink(item: NavLinkItem, pathname: string, collapsed: boolean) {
  const Icon = item.icon;
  const active = isNavLinkActive(pathname, item.href);
  return (
    <Link
      href={item.href}
      prefetch={false}
      className={cn(
        'flex items-center gap-3 rounded-xl px-3 py-2 text-sm',
        active ? navLinkActiveStyles : navLinkInactiveStyles,
        collapsed && 'justify-center px-0',
      )}
    >
      <Icon className={cn('h-5 w-5', collapsed && 'h-6 w-6')} />
      {!collapsed && <span className="overflow-hidden whitespace-nowrap">{item.title}</span>}
    </Link>
  );
}

function MobileMenu({
  isOpen,
  onClose,
  primaryItems,
}: {
  isOpen: boolean;
  onClose: () => void;
  primaryItems: NavItem[];
}) {
  const pathname = usePathname();
  const [openDropdowns, setOpenDropdowns] = useState(() => getInitialOpenDropdowns(pathname));
  const dragStartYRef = React.useRef<number | null>(null);
  const dragOffsetRef = React.useRef(0);
  const [dragOffset, setDragOffset] = useState(0);

  useEffect(() => {
    setOpenDropdowns((prev) => ({
      ...prev,
      ...(isResourcesNavSectionActive(pathname) ? { Resources: true } : {}),
      ...(pathname.startsWith('/ucat') ? { UCAT: true } : {}),
      ...(pathname.startsWith('/interviews') ? { Interviews: true } : {}),
    }));
  }, [pathname]);

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (target.hasAttribute('data-mobile-menu-overlay')) {
        onClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, onClose]);

  useEffect(() => {
    onClose();
  }, [pathname, onClose]);

  useEffect(() => {
    if (!isOpen) {
      dragStartYRef.current = null;
      dragOffsetRef.current = 0;
      setDragOffset(0);
    }
  }, [isOpen]);

  const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    dragStartYRef.current = event.touches[0]?.clientY ?? null;
    dragOffsetRef.current = 0;
    setDragOffset(0);
  };

  const handleTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    if (dragStartYRef.current == null) return;
    const nextOffset = Math.max(0, (event.touches[0]?.clientY ?? dragStartYRef.current) - dragStartYRef.current);
    dragOffsetRef.current = nextOffset;
    setDragOffset(nextOffset);
  };

  const handleTouchEnd = () => {
    if (dragOffsetRef.current > 96) {
      onClose();
    }
    dragStartYRef.current = null;
    dragOffsetRef.current = 0;
    setDragOffset(0);
  };

  const getChildLinkClass = (parentHref: string) => (href: string) =>
    cn(
      'rounded-xl px-3 py-2 text-sm',
      isDropdownChildActive(pathname, parentHref, href)
        ? navActiveStyles
        : cn('text-muted-foreground', navLinkInactiveStyles),
    );

  const toggleDropdown = (title: string) => {
    setOpenDropdowns((prev) => ({ ...prev, [title]: !prev[title] }));
  };

  return (
    <>
      {isOpen && (
        <div
          data-mobile-menu-overlay
          className="fixed inset-0 z-[70] bg-black/60 transition-opacity duration-300 md:hidden"
          onClick={onClose}
        />
      )}

      <div
        className={cn(
          'fixed inset-x-0 bottom-0 z-[80] flex h-[88dvh] flex-col overflow-hidden rounded-t-3xl border-0 bg-card shadow-2xl ring-1 ring-black/10 transition-transform duration-300 ease-out dark:bg-brand-dark-card dark:ring-white/10 md:hidden',
          dragStartYRef.current != null && 'transition-none',
          isOpen ? 'translate-y-0' : 'translate-y-full',
        )}
        style={isOpen && dragOffset > 0 ? { transform: `translateY(${dragOffset}px)` } : undefined}
      >
        <div
          className="flex h-14 shrink-0 touch-pan-y items-center px-4"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
        >
          <h2 className="text-lg font-semibold">Altitutor Tutor</h2>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <nav className="flex flex-col gap-1 p-2">
            {primaryItems.map((item, index) => {
              if (item.type === 'heading') {
                return (
                  <div
                    key={`heading-${index}`}
                    className="px-3 pb-2 pt-4 text-xs font-semibold text-muted-foreground"
                  >
                    {item.title}
                  </div>
                );
              }
              if (item.type === 'dropdown') {
                const open = openDropdowns[item.title] ?? false;
                const isActive = isDropdownParentActive(pathname, item.href);
                const Icon = item.icon;
                const childLinkClass = getChildLinkClass(item.href);
                return (
                  <div key={item.href} className="flex flex-col gap-0">
                    <div
                      className={cn(
                        'flex items-center gap-1 rounded-xl px-2 py-2 text-sm',
                        isActive ? navLinkActiveStyles : navLinkInactiveStyles,
                      )}
                    >
                      <Link href={item.href} prefetch={false} className="flex min-w-0 flex-1 items-center gap-3 px-1">
                        <Icon className="h-5 w-5 shrink-0" />
                        <span className="text-left">{item.title}</span>
                      </Link>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          toggleDropdown(item.title);
                        }}
                        className="shrink-0 rounded-lg p-1 hover:bg-black/10 dark:hover:bg-white/10"
                        aria-expanded={open}
                        aria-label={open ? `Collapse ${item.title} menu` : `Expand ${item.title} menu`}
                      >
                        <ChevronDown
                          className={cn(
                            'h-4 w-4 transition-transform duration-300 ease-out motion-reduce:transition-none',
                            open ? 'rotate-0' : '-rotate-90',
                          )}
                        />
                      </button>
                    </div>
                    <NavSubmenu open={open}>
                      {item.children.map((child, childIndex) =>
                        renderUcatDropdownChild(child, childIndex, childLinkClass),
                      )}
                    </NavSubmenu>
                  </div>
                );
              }
              const Icon = item.icon;
              const active = isNavLinkActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={false}
                  className={cn(
                    'flex items-center gap-3 rounded-xl px-3 py-2 text-sm',
                    active ? navLinkActiveStyles : navLinkInactiveStyles,
                  )}
                >
                  <Icon className="h-5 w-5" />
                  <span>{item.title}</span>
                </Link>
              );
            })}
          </nav>
        </ScrollArea>

        <nav className="shrink-0 border-t border-black/[0.06] p-2 dark:border-white/10">
          {renderSettingsLink(settingsNavItem, pathname, false)}
        </nav>
      </div>
    </>
  );
}

function SidebarNav({
  className,
  collapsed,
  onToggle,
  primaryItems,
  ...props
}: SidebarNavProps & { primaryItems: NavItem[] }) {
  const pathname = usePathname();
  const [openDropdowns, setOpenDropdowns] = useState(() => getInitialOpenDropdowns(pathname));

  useEffect(() => {
    setOpenDropdowns((prev) => ({
      ...prev,
      ...(isResourcesNavSectionActive(pathname) ? { Resources: true } : {}),
      ...(pathname.startsWith('/ucat') ? { UCAT: true } : {}),
      ...(pathname.startsWith('/interviews') ? { Interviews: true } : {}),
    }));
  }, [pathname]);

  const getChildLinkClass = (parentHref: string) => (href: string) =>
    cn(
      'rounded-xl px-2 py-1.5 text-sm whitespace-nowrap overflow-hidden',
      isDropdownChildActive(pathname, parentHref, href)
        ? navActiveStyles
        : cn('text-muted-foreground', navLinkInactiveStyles),
    );

  const toggleDropdown = (title: string) => {
    setOpenDropdowns((prev) => ({ ...prev, [title]: !prev[title] }));
  };

  return (
    <div
      className={cn(
        'hidden h-full min-h-0 shrink-0 flex-col rounded-2xl border-0 bg-card shadow-[0_8px_30px_rgb(0,0,0,0.06)] ring-1 ring-black/[0.06] transition-all duration-300 ease-out dark:bg-brand-dark-card dark:shadow-[0_8px_30px_rgb(0,0,0,0.35)] dark:ring-white/10 md:flex',
        collapsed ? 'w-[72px]' : 'w-[250px]',
        className,
      )}
      {...props}
    >
      <div
        className={cn(
          'flex h-14 shrink-0 items-center',
          collapsed ? 'justify-center px-0' : 'gap-2 px-3',
        )}
      >
        <Button
          variant="ghost"
          size="icon"
          onClick={onToggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className={cn(
            'shrink-0 rounded-xl hover:bg-muted/80 dark:hover:bg-white/[0.07]',
            collapsed && 'size-10',
          )}
        >
          <AnimatedHamburgerIcon isOpen={!collapsed} />
        </Button>
        {!collapsed && (
          <div className="min-w-0 flex-1 overflow-hidden transition-opacity duration-300">
            <h2 className="whitespace-nowrap text-lg font-semibold">Altitutor Tutor</h2>
          </div>
        )}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <nav className="flex flex-col gap-1 p-2">
          {primaryItems.map((item, index) => {
            if (item.type === 'heading') {
              return (
                <div
                  key={`heading-${index}`}
                  className={cn(
                    'px-3 pb-2 pt-4 text-xs font-semibold text-muted-foreground',
                    collapsed && 'px-0 text-center',
                  )}
                >
                  {!collapsed && (
                    <span className="overflow-hidden whitespace-nowrap">{item.title}</span>
                  )}
                  {collapsed && <div className="mx-auto h-px max-w-[28px] bg-border" />}
                </div>
              );
            }
            if (item.type === 'dropdown') {
              const open = openDropdowns[item.title] ?? false;
              const isActive = isDropdownParentActive(pathname, item.href);
              const Icon = item.icon;
              const childLinkClass = getChildLinkClass(item.href);
              if (collapsed) {
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={false}
                    className={cn(
                      'flex items-center justify-center rounded-xl px-0 py-2 text-sm',
                      isActive ? navLinkActiveStyles : navLinkInactiveStyles,
                    )}
                  >
                    <Icon className="h-6 w-6" />
                  </Link>
                );
              }
              return (
                <div key={item.href} className="flex flex-col gap-0">
                  <div
                    className={cn(
                      'flex items-center gap-1 rounded-xl px-2 py-2 text-sm',
                      isActive ? navLinkActiveStyles : navLinkInactiveStyles,
                    )}
                  >
                    <Link href={item.href} prefetch={false} className="flex min-w-0 flex-1 items-center gap-3 px-1">
                      <Icon className="h-5 w-5 shrink-0" />
                      <span className="overflow-hidden whitespace-nowrap text-left">{item.title}</span>
                    </Link>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        toggleDropdown(item.title);
                      }}
                      className="shrink-0 rounded-lg p-1 hover:bg-black/10 dark:hover:bg-white/10"
                      aria-expanded={open}
                      aria-label={open ? `Collapse ${item.title} menu` : `Expand ${item.title} menu`}
                    >
                      <ChevronDown
                        className={cn(
                          'h-4 w-4 transition-transform duration-300 ease-out motion-reduce:transition-none',
                          open ? 'rotate-0' : '-rotate-90',
                        )}
                      />
                    </button>
                  </div>
                  <NavSubmenu open={open}>
                    {item.children.map((child, childIndex) =>
                      renderUcatDropdownChild(child, childIndex, childLinkClass, collapsed),
                    )}
                  </NavSubmenu>
                </div>
              );
            }
            const Icon = item.icon;
            const active = isNavLinkActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false}
                className={cn(
                  'flex items-center gap-3 rounded-xl px-3 py-2 text-sm',
                  active ? navLinkActiveStyles : navLinkInactiveStyles,
                  collapsed && 'justify-center px-0',
                )}
              >
                <Icon className={cn('h-5 w-5', collapsed && 'h-6 w-6')} />
                {!collapsed && (
                  <span className="overflow-hidden whitespace-nowrap">{item.title}</span>
                )}
              </Link>
            );
          })}
        </nav>
      </ScrollArea>

      <nav className="mt-auto shrink-0 border-t border-black/[0.06] p-2 dark:border-white/10">
        {renderSettingsLink(settingsNavItem, pathname, collapsed)}
      </nav>
    </div>
  );
}

export default function TutorClientLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const { isOpen: isMobileMenuOpen, close: closeMobileMenu } = useMobileMenu();
  const ucatAccess = useUcatAccess();
  const isUcatTutor = !!ucatAccess.data;
  const interviewAccess = useInterviewAccess();
  const primaryItems = useTutorPrimaryNavItems(isUcatTutor, !!interviewAccess.data);

  const toggleSidebar = () => {
    setCollapsed(!collapsed);
  };

  if (isInterviewFullscreenPath(pathname) || isUcatLiveSessionPath(pathname)) {
    return <TutorToolbarViewsProvider>{children}</TutorToolbarViewsProvider>;
  }

  return (
    <TutorToolbarViewsProvider>
      <MobileMenu isOpen={isMobileMenuOpen} onClose={closeMobileMenu} primaryItems={primaryItems} />
      <div data-tutor-workspace className="flex h-[calc(100dvh-var(--navbar-height))] min-h-0 overflow-hidden bg-background md:gap-3 md:p-3">
        <SidebarNav collapsed={collapsed} onToggle={toggleSidebar} primaryItems={primaryItems} />
        <div className="min-h-0 min-w-0 flex-1 overflow-auto rounded-2xl bg-card/45 ring-1 ring-black/[0.04] dark:bg-brand-dark-card/25 dark:ring-white/[0.06]">
          <div className={cn('mx-auto min-h-min w-full min-w-0', TUTOR_CONTENT_MAX, TUTOR_SHELL_PAD_X)}>
            <ActiveInterviewBanner />
            {children}
          </div>
        </div>
      </div>
    </TutorToolbarViewsProvider>
  );
}
