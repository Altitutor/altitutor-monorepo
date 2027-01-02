/** @jest-environment jsdom */
import React from 'react'
import { render, screen } from '@testing-library/react'
import { UcatDashboardPage } from '../UcatDashboardPage'

jest.mock('@/features/ucat/shared/hooks/useUcatAccess', () => ({ useUcatAccess: () => ({ isLoading: false, data: true }) }))

it('DEV-598 labels the replacement UCAT Sessions destination on the dashboard', () => {
  render(<UcatDashboardPage />)
  const link = screen.getByRole('link', { name: /Sessions.*Prepare UCAT sessions/ })
  expect(link.getAttribute('href')).toBe('/ucat/classes')
})
