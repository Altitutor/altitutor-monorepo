/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import { UcatLearningModuleLessonPreview } from '../UcatLearningModuleLessonPreview'
import type { DraftBlock } from '../../lib/learning-module-editor-types'

const video = (url: string): DraftBlock => ({
  id: 'a5980000-0000-4000-8000-000000000031', clientId: 'a5980000-0000-4000-8000-000000000031',
  block_type: 'video', require_completion_before_next: false, content: { url },
  question_stem_id: null, question_id: null, file_id: null, skill_trainer_id: null,
})

it('DEV-598 offers neutral live video help without treating iframe events as failures', () => {
  const first = 'http://127.0.0.1:52901/lesson-one'
  const second = 'http://127.0.0.1:52901/lesson-two'
  const { rerender } = render(<UcatLearningModuleLessonPreview title="Logical puzzle foundations" description="" blocks={[video(first)]} live />)
  expect(screen.getByTitle('Lesson video').getAttribute('src')).toBe(first)
  expect(screen.getByText('If the video does not play, check your connection and try again.')).toBeTruthy()
  fireEvent.error(screen.getByTitle('Lesson video'))
  expect(screen.queryByRole('alert')).toBeNull()
  rerender(<UcatLearningModuleLessonPreview title="Logical puzzle foundations" description="" blocks={[video(second)]} live />)
  expect(screen.getByTitle('Lesson video').getAttribute('src')).toBe(second)
  expect(screen.getByText('If the video does not play, check your connection and try again.')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})
