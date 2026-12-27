/** @jest-environment node */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { chromium } from '@playwright/test'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { UcatLiveCall } from '../../../../../../../../packages/ui/src/components/ucat-live-call'
import { InterviewGroupVideoStage } from '../../../../../../../../packages/ui/src/components/interview-video-stage'

jest.setTimeout(30_000)

it('DEV-598 keeps the UCAT call stage at 16:9 at desktop and narrow widths without unmounting participants in focus view', async () => {
  const participants = ['Tutor', 'Student one', 'Student two'].map((name) => ({ id: name, content: React.createElement('span', null, name) }))
  const call = renderToStaticMarkup(React.createElement(UcatLiveCall, { getTicket: async () => ({ url: 'https://example.invalid', token: 'unused' }) }))
  const focus = renderToStaticMarkup(React.createElement(InterviewGroupVideoStage, { participants, activeSpeakerId: 'Student one', grid: false, aspectVideo: true, label: 'Focused session call' }))
  const grid = renderToStaticMarkup(React.createElement(InterviewGroupVideoStage, { participants, activeSpeakerId: null, grid: true, aspectVideo: true, label: 'Participant grid' }))
  const interview = renderToStaticMarkup(React.createElement(InterviewGroupVideoStage, { participants, activeSpeakerId: null, grid: true, label: 'Interview grid' }))
  const html = `<div id="call">${call}</div><div id="focus">${focus}</div><div id="grid">${grid}</div><div id="interview">${interview}</div>`
  const css = await postcss([tailwindcss({ content: [{ raw: html, extension: 'html' }] })]).process('@tailwind base; @tailwind utilities;', { from: undefined })
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 1000 } })
    page.setDefaultTimeout(5_000)
    await page.setContent(`<style>${css.css}</style>${html}`)
    for (const width of [800, 320]) {
      await page.locator('#call, #focus, #grid, #interview').evaluateAll((elements, value) => elements.forEach((element) => { (element as HTMLElement).style.width = `${value}px` }), width)
      const interviewBounds = await page.getByRole('group', { name: 'Interview grid' }).boundingBox()
      expect(interviewBounds?.height).toBe(288)
      for (const label of ['Session call focus', 'Focused session call', 'Participant grid']) {
        const bounds = await page.getByRole('group', { name: label }).boundingBox()
        expect(bounds).not.toBeNull()
        expect(bounds!.width / bounds!.height).toBeCloseTo(16 / 9, 2)
      }
      for (const group of ['#focus', '#grid']) {
        const stage = await page.locator(group).getByRole('group').boundingBox()
        expect(stage).not.toBeNull()
        for (const name of ['Tutor', 'Student one', 'Student two']) {
          const tile = await page.locator(group).getByText(name).locator('..').boundingBox()
          expect(tile).not.toBeNull()
          expect(tile!.width / tile!.height).toBeCloseTo(16 / 9, 1)
          expect(tile!.y).toBeGreaterThanOrEqual(stage!.y)
          expect(tile!.y + tile!.height).toBeLessThanOrEqual(stage!.y + stage!.height)
        }
      }
    }
    for (const name of ['Tutor', 'Student one', 'Student two']) expect(await page.locator('#focus').getByText(name).count()).toBe(1)
    await page.close()
  } finally { await browser.close() }
})
