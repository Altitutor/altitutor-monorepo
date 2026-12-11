'use client';

import { ActiveInterviewBanner } from "@/features/interviews/components/ActiveInterviewBanner";

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Home,
  Calendar,
  BookOpen,
  Brain,
  CreditCard,
  Settings,
  ChevronDown,
  BadgePercent,
  ReceiptText,
  Repeat2,
  WalletCards,
  MessagesSquare,
  FileText,
} from 'lucide-react';
import { Button, AnimatedHamburgerIcon } from '@altitutor/ui';
import {
  getResourceSubjectHref,
  getResourceSubjectNavLabel,
  isResourceSubjectNavActive,
  isResourcesNavSectionActive,
} from '@altitutor/shared';
import { cn, navActiveStyles, navLinkActiveStyles, navLinkInactiveStyles } from '@/shared/utils';
import { ScrollArea } from '@altitutor/ui';
import { useMobileMenu } from '@/shared/contexts/MobileMenuContext';
import { WelcomeModalGate } from '@/features/welcome';
import {
  OnboardingAutoStart,
  OnboardingProvider,
  STUDENT_NEXTSTEP_FIXED_VIEWPORT_ID,
  getNavTourAttr,
} from '@/features/onboarding';
import { useDueFlashcardCount } from '@/features/flashcards/hooks/useFlashcards';
import { UcatResourcesNavigationDialog, useResourceSubjectNavItems } from '@/features/resources';
import { getUcatSessionsUrl, isUcatSubject } from '@/features/resources/lib/ucat-resources';
import type { LucideIcon } from 'lucide-react';
import { useInterviewAccess } from '@/features/interviews/hooks/use-interviews';
import { isStudentInterviewRoom } from '@/features/interviews/lib/routes';
import { STUDENT_CONTENT_MAX, STUDENT_SHELL_PAD_X } from '@/shared/lib/student-layout';

interface SidebarNavProps extends React.HTMLAttributes<HTMLDivElement> {
  collapsed: boolean;
  onToggle: () => void;
}

type NavLink = { title: string; href: string; icon: LucideIcon; confirmUcatNavigation?: boolean };

type NavItem =
  | { type?: 'link'; title: string; href: string; icon: LucideIcon; badge?: number }
  | { type: 'dropdown'; title: string; href: string; icon: LucideIcon; children: NavLink[] };

type NavLinkItem = { title: string; href: string; icon: LucideIcon };

const settingsNavItem: NavLinkItem = { title: 'Settings', href: '/settings', icon: Settings };

function isNavLinkActive(pathname: string, href: string): boolean {
  if (pathname === href) return true;
  if (href === '/') return false;
  if (href === '/resources/flashcards') {
    return pathname === '/resources/flashcards' || pathname.startsWith('/resources/flashcards/');
  }
  return pathname.startsWith(`${href}/`);
}

function isDropdownParentActive(pathname: string, parentHref: string): boolean {
  if (parentHref === '/resources') {
    return isResourcesNavSectionActive(pathname, { excludeFlashcards: true });
  }
  return pathname.startsWith(parentHref);
}

function isDropdownChildActive(pathname: string, parentHref: string, childHref: string): boolean {
  if (parentHref === '/resources') {
    return isResourceSubjectNavActive(pathname, childHref);
  }
  if (childHref === '/interviews/mock-interviews' && pathname.startsWith('/interviews/rounds/')) return true;
  return isNavLinkActive(pathname, childHref);
}

function getInitialOpenDropdowns(pathname: string): Record<string, boolean> {
  return {
    Resources: isResourcesNavSectionActive(pathname, { excludeFlashcards: true }),
    Billing: pathname.startsWith('/billing'),
    Interviews: pathname.startsWith('/interviews'),
  };
}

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

function renderDropdownChild(
  child: NavLink,
  linkClassName: (href: string) => string,
) {
  const Icon = child.icon;
  const content = (
    <>
      <Icon className="h-4 w-4 shrink-0 opacity-80" aria-hidden />
      <span className="truncate">{child.title}</span>
    </>
  );

  if (child.confirmUcatNavigation) {
    return (
      <UcatResourcesNavigationDialog
        key={child.href}
        className={cn(linkClassName(child.href), 'flex w-full items-center gap-2 text-left')}
      >
        {content}
      </UcatResourcesNavigationDialog>
    );
  }

  return (
    <Link
      key={child.href}
      href={child.href}
      prefetch={false}
      className={cn(linkClassName(child.href), 'flex items-center gap-2')}
    >
      {content}
    </Link>
  );
}

function DueCountBadge({ count }: { count: number }) {
  return (
    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-lightBlue px-1.5 text-[11px] font-semibold tabular-nums text-brand-dark-bg">
      {count}
    </span>
  );
}

function renderSettingsLink(
  item: NavLinkItem,
  pathname: string,
  collapsed: boolean,
  /**
   * Only the desktop sidebar should expose tour anchors. MobileMenu is always
   * mounted (off-screen when closed), and nextstepjs uses `querySelector`, so
   * duplicate `data-tour` attrs make the card latch onto the wrong target.
   */
  includeTourAttr: boolean,
) {
  const Icon = item.icon;
  const active = isNavLinkActive(pathname, item.href);
  return (
    <Link
      href={item.href}
      prefetch={false}
      {...(includeTourAttr ? { 'data-tour': getNavTourAttr(item.href) } : {})}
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

function renderNavItem(
  item: NavItem,
  pathname: string,
  collapsed: boolean,
  openDropdowns: Record<string, boolean>,
  onToggleDropdown: (title: string) => void,
  getChildLinkClass: (parentHref: string) => (href: string) => string,
  includeTourAttr: boolean,
) {
  if (item.type === 'dropdown') {
    const open = openDropdowns[item.title] ?? false;
    const isActive = isDropdownParentActive(pathname, item.href);
    const Icon = item.icon;
    const childLinkClass = getChildLinkClass(item.href);
    const tourAttr = includeTourAttr
      ? { 'data-tour': getNavTourAttr(item.href) }
      : {};

    if (collapsed) {
      return (
        <Link
          key={item.href}
          href={item.href}
          prefetch={false}
          {...tourAttr}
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
          {...tourAttr}
          className={cn(
            'flex items-center gap-1 rounded-xl px-2 py-2 text-sm',
            isActive ? navLinkActiveStyles : navLinkInactiveStyles,
          )}
        >
          <Link
            href={item.href}
            prefetch={false}
            className="flex min-w-0 flex-1 items-center gap-3 px-1"
          >
            <Icon className="h-5 w-5 shrink-0" />
            <span className="overflow-hidden whitespace-nowrap text-left">{item.title}</span>
          </Link>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onToggleDropdown(item.title);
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
          {item.children.map((child) => renderDropdownChild(child, childLinkClass))}
        </NavSubmenu>
      </div>
    );
  }

  const Icon = item.icon;
  const active = isNavLinkActive(pathname, item.href);
  const badge = item.badge && item.badge > 0 ? item.badge : 0;
  return (
    <Link
      key={item.href}
      href={item.href}
      prefetch={false}
      aria-label={badge > 0 ? `${item.title}, ${badge} due` : undefined}
      {...(includeTourAttr ? { 'data-tour': getNavTourAttr(item.href) } : {})}
      className={cn(
        'flex items-center gap-3 rounded-xl px-3 py-2 text-sm',
        active ? navLinkActiveStyles : navLinkInactiveStyles,
        collapsed && 'justify-center px-0',
      )}
    >
      <span className="relative shrink-0">
        <Icon className={cn('h-5 w-5', collapsed && 'h-6 w-6')} />
        {collapsed && badge > 0 ? (
          <span className="absolute -right-2 -top-2">
            <DueCountBadge count={badge} />
          </span>
        ) : null}
      </span>
      {!collapsed && <span className="min-w-0 flex-1 overflow-hidden whitespace-nowrap">{item.title}</span>}
      {!collapsed && badge > 0 ? <DueCountBadge count={badge} /> : null}
    </Link>
  );
}

function useStudentPrimaryNavItems(): NavItem[] {
  const { data: subjects } = useResourceSubjectNavItems();
  const { data: interviewAccess } = useInterviewAccess();
  const { data: dueCount = 0 } = useDueFlashcardCount();

  return useMemo(() => {
    const resourceChildren: NavLink[] = (subjects ?? []).map((subject) => {
      const isUcat = isUcatSubject(subject);

      return {
        title: getResourceSubjectNavLabel(subject),
        href: isUcat ? getUcatSessionsUrl() : getResourceSubjectHref(subject),
        icon: BookOpen,
        confirmUcatNavigation: isUcat,
      };
    });

    return [
      { title: 'Dashboard', href: '/dashboard', icon: Home },
      { title: 'Classes', href: '/classes', icon: Calendar },
      ...(interviewAccess?.hasAccess ? [{
        type: 'dropdown' as const,
        title: 'Interviews',
        href: '/interviews',
        icon: MessagesSquare,
        children: [
          { title: 'Mock interviews', href: '/interviews/mock-interviews', icon: MessagesSquare },
          { title: 'Performance reviews', href: '/interviews/performance-reviews', icon: FileText },
        ],
      }] : []),
      {
        type: 'dropdown',
        title: 'Resources',
        href: '/resources',
        icon: BookOpen,
        children: resourceChildren,
      },
      { title: 'Flashcards', href: '/resources/flashcards', icon: Brain, badge: dueCount },
      {
        type: 'dropdown',
        title: 'Billing',
        href: '/billing',
        icon: CreditCard,
        children: [
          { title: 'Invoices', href: '/billing/invoices', icon: ReceiptText },
          { title: 'Payment methods', href: '/billing/payment-methods', icon: WalletCards },
          { title: 'Subscriptions', href: '/billing/subscriptions', icon: Repeat2 },
          { title: 'Subsidies', href: '/billing/subsidies', icon: BadgePercent },
        ],
      },
    ];
  }, [dueCount, subjects, interviewAccess?.hasAccess]);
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
    if (isResourcesNavSectionActive(pathname, { excludeFlashcards: true })) {
      setOpenDropdowns((prev) => ({ ...prev, Resources: true }));
    }
    if (pathname.startsWith('/billing')) {
      setOpenDropdowns((prev) => ({ ...prev, Billing: true }));
    }
    if (pathname.startsWith('/interviews')) {
      setOpenDropdowns((prev) => ({ ...prev, Interviews: true }));
    }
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
          <h2 className="text-lg font-semibold">Altitutor Student</h2>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <nav className="flex flex-col gap-1 p-2">
            {primaryItems.map((item) =>
              renderNavItem(
                item,
                pathname,
                false,
                openDropdowns,
                toggleDropdown,
                getChildLinkClass,
                false,
              ),
            )}
          </nav>
        </ScrollArea>

        <nav className="shrink-0 p-2">
          {renderSettingsLink(settingsNavItem, pathname, false, false)}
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
    if (isResourcesNavSectionActive(pathname, { excludeFlashcards: true })) {
      setOpenDropdowns((prev) => ({ ...prev, Resources: true }));
    }
    if (pathname.startsWith('/billing')) {
      setOpenDropdowns((prev) => ({ ...prev, Billing: true }));
    }
    if (pathname.startsWith('/interviews')) {
      setOpenDropdowns((prev) => ({ ...prev, Interviews: true }));
    }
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
            <h2 className="whitespace-nowrap text-lg font-semibold">Altitutor Student</h2>
          </div>
        )}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <nav className="flex flex-col gap-1 p-2">
          {primaryItems.map((item) =>
            renderNavItem(
              item,
              pathname,
              collapsed,
              openDropdowns,
              toggleDropdown,
              getChildLinkClass,
              true,
            ),
          )}
        </nav>
      </ScrollArea>

      <nav className="mt-auto shrink-0 p-2">
        {renderSettingsLink(settingsNavItem, pathname, collapsed, true)}
      </nav>
    </div>
  );
}

export default function StudentClientLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const { isOpen: isMobileMenuOpen, close: closeMobileMenu } = useMobileMenu();
  const primaryItems = useStudentPrimaryNavItems();

  const toggleSidebar = () => {
    setCollapsed(!collapsed);
  };

  if (isStudentInterviewRoom(pathname)) return <>{children}</>;

  return (
    <OnboardingProvider>
      <OnboardingAutoStart />
      <MobileMenu isOpen={isMobileMenuOpen} onClose={closeMobileMenu} primaryItems={primaryItems} />
      <div data-student-workspace className={cn(
        'flex h-[calc(100dvh-var(--navbar-height))] min-h-0 overflow-hidden bg-background md:gap-3 md:p-3 [--student-content-inset:0px]',
        collapsed ? 'md:[--student-content-inset:96px]' : 'md:[--student-content-inset:274px]',
      )}>
        <SidebarNav collapsed={collapsed} onToggle={toggleSidebar} primaryItems={primaryItems} />
        <div className="min-h-0 min-w-0 flex-1 overflow-auto rounded-2xl bg-card/45 ring-1 ring-black/[0.04] dark:bg-brand-dark-card/25 dark:ring-white/[0.06]">
          <div
            className={cn(
              'mx-auto min-h-min w-full min-w-0',
              STUDENT_CONTENT_MAX,
              STUDENT_SHELL_PAD_X,
            )}
          >
            <ActiveInterviewBanner />
            {children}
          </div>
        </div>
      </div>
      <div
        id={STUDENT_NEXTSTEP_FIXED_VIEWPORT_ID}
        className="pointer-events-none fixed inset-0 z-[1100]"
      />
      <WelcomeModalGate />
    </OnboardingProvider>
  );
}
