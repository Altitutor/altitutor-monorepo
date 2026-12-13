import type { Folder } from '@/features/notes/types';
import { canMoveToFolder, readWorkspaceDrag, type WorkspaceMoveItem } from '../moves';

function folder(id: string, parent_id: string | null, deleted_at: string | null = null): Folder {
  return { id, name: id, parent_id, deleted_at, admin_revision: 1, created_at: '', updated_at: '', created_by: '', deleted_by: null };
}

const folders = new Map([
  ['first', folder('first', null)],
  ['child', folder('child', 'first')],
  ['other', folder('other', null)],
  ['retired', folder('retired', null, '2026-12-02T00:00:00Z')],
  ['cycle', folder('cycle', 'cycle')],
]);

describe('Files drag targets', () => {
  it('rejects a folder drop on itself, a descendant, or its current parent', () => {
    const first: WorkspaceMoveItem = { kind: 'folder', id: 'first', folderId: null };
    expect(canMoveToFolder(first, 'first', folders)).toBe(false);
    expect(canMoveToFolder(first, 'child', folders)).toBe(false);
    expect(canMoveToFolder(first, null, folders)).toBe(false);
    expect(canMoveToFolder(first, 'other', folders)).toBe(true);
  });

  it('allows moving files to the root and rejects missing, retired, and cyclic destinations', () => {
    const file: WorkspaceMoveItem = { kind: 'file', id: 'file', folderId: 'first' };
    expect(canMoveToFolder(file, null, folders)).toBe(true);
    expect(canMoveToFolder(file, 'child', folders)).toBe(true);
    for (const id of ['missing', 'retired', 'cycle']) {
      expect(canMoveToFolder(file, id, folders)).toBe(false);
    }
  });

  it('retains the source folder for the conditional move and rejects unsupported payloads', () => {
    expect(readWorkspaceDrag('{"kind":"folder","id":"child","folderId":"first"}')).toEqual({
      kind: 'folder', id: 'child', folderId: 'first',
    });
    expect(readWorkspaceDrag('{"kind":"form-responses","id":"response","folderId":null}')).toBeNull();
    expect(readWorkspaceDrag('{"kind":"file","id":"file"}')).toBeNull();
    expect(readWorkspaceDrag('garbage')).toBeNull();
  });
});
