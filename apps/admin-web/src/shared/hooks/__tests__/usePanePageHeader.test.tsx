import { render, screen } from '@testing-library/react';
import { useState } from 'react';
import { AdminPageActionsTarget } from '@/shared/components/AdminPageActions';
import { PanePageHeaderTarget, usePanePageHeader, type PanePageTitle } from '../usePanePageHeader';

jest.mock('next/navigation', () => ({ usePathname: () => '/files/workbooks/example' }));

function Editor({ title }: { title: string }) {
  return usePanePageHeader({
    title,
    folderId: 'folder',
    status: <span role="status">Saved</span>,
    actions: <button type="button">File actions</button>,
  });
}

function Pane({ title }: { title?: string }) {
  const [entry, setTitle] = useState<PanePageTitle | null>(null);
  const [status, setStatus] = useState<HTMLDivElement | null>(null);
  const [actions, setActions] = useState<HTMLDivElement | null>(null);

  return (
    <PanePageHeaderTarget.Provider value={{ setTitle, status }}>
      <AdminPageActionsTarget.Provider value={{ primary: actions, secondary: null }}>
        <header>
          <nav aria-label="Breadcrumb"><span>{entry?.title ?? 'Files'}</span><div ref={setStatus} /></nav>
          <div ref={setActions} />
        </header>
        <main>{title && <Editor title={title} />}</main>
      </AdminPageActionsTarget.Provider>
    </PanePageHeaderTarget.Provider>
  );
}

it('keeps the document title, saving state and actions in one header and clears them on exit', () => {
  const { rerender } = render(<Pane title="Class planner" />);
  const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
  const header = screen.getByRole('banner');

  expect(breadcrumb).toHaveTextContent('Class planner');
  expect(breadcrumb).toContainElement(screen.getByRole('status'));
  expect(header).toContainElement(screen.getByRole('button', { name: 'File actions' }));

  rerender(<Pane title="Renamed planner" />);
  expect(breadcrumb).toHaveTextContent('Renamed planner');

  rerender(<Pane />);
  expect(breadcrumb).toHaveTextContent('Files');
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'File actions' })).not.toBeInTheDocument();
});
