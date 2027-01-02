'use client'

import { useState, type ReactNode } from 'react'
import { ResponsiveResizablePanels, SegmentedControl } from '@altitutor/ui'

export function PreparationPanels({ id, primary, secondary }: { id: string; primary: ReactNode; secondary: ReactNode }) {
  const [mobilePanel, setMobilePanel] = useState<'primary' | 'secondary'>('primary')
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0 border-b p-2 lg:hidden">
        <SegmentedControl fullWidth value={mobilePanel} onValueChange={setMobilePanel} aria-label="Content workspace" options={[{ value: 'primary', label: 'Blocks' }, { value: 'secondary', label: 'Resources' }]} />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <ResponsiveResizablePanels
          id={id}
          breakpoint="lg"
          primaryDefaultSize="62%"
          primaryMinSize={320}
          secondaryDefaultSize={420}
          secondaryMinSize={300}
          secondaryMaxSize={680}
          handleLabel="Resize resource sidebar"
          mobilePanel={mobilePanel}
          primary={primary}
          secondary={secondary}
        />
      </div>
    </div>
  )
}
