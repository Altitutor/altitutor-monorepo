'use client'

import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
import { Navbar, MainContent } from '@/shared/components'
import { CommandPaletteHost } from '@/shared/components/CommandPaletteHost'
import { UcatGenerationRunReviewHost } from '@/features/ucat/questions/components/generated/UcatGenerationRunReviewHost'

export function CastAwareShell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  if (pathname.startsWith('/ucat-cast/')) return children
  return <><CommandPaletteHost /><div className="flex flex-col min-h-dvh bg-background dark:bg-brand-dark-bg"><Navbar /><MainContent>{children}</MainContent><UcatGenerationRunReviewHost /></div></>
}
