import { AlertCircle } from 'lucide-react';
import { Button } from '@altitutor/ui';
import type { WorkspaceDatabaseField } from '../contract';
import type { DatabaseCellWrites } from '../hooks/useDatabaseCellWrites';
import { formatDatabaseValue } from './DatabaseCellEditor';

export function DatabaseWriteNotices({ fields, edits, recordId, onOpenRecord, drafts = false }: {
  fields: WorkspaceDatabaseField[];
  edits: DatabaseCellWrites;
  recordId?: string;
  onOpenRecord?: (recordId: string) => void;
  drafts?: boolean;
}) {
  const failedWrites = Object.entries(edits.writes).filter(([, write]) =>
    write.state !== 'saving' && (write.state === 'draft') === drafts && (!recordId || write.recordId === recordId));
  if (!failedWrites.length) return null;

  return (
    <div aria-label="Unsaved edits" className="max-h-36 shrink-0 divide-y overflow-y-auto border-b bg-muted/35">
      {failedWrites.map(([key, write]) => {
        if (write.state === 'saving') return null;
        const name = fields.find(({ id }) => id === write.fieldId)?.name ?? 'Unavailable column';
        const value = write.state === 'draft' ? write.raw : formatDatabaseValue(write.value);
        const notice = write.state === 'draft' ? 'Unsubmitted draft' : write.state === 'conflict' ? 'Changed in another session' : write.error;
        return (
          <div key={key} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-sm">
            <div className="flex min-w-0 items-start gap-2">
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
              <div className="min-w-0">
                <p role="alert" className="font-medium">{name}: {notice}</p>
                <p className="max-w-80 truncate text-xs text-muted-foreground" title={value}>Your edit: {value || 'Empty'}</p>
                {write.state === 'conflict' && <p className="max-w-80 truncate text-xs text-muted-foreground" title={formatDatabaseValue(write.current.value)}>Current: {formatDatabaseValue(write.current.value) || 'Empty'}</p>}
              </div>
            </div>
            <div className="flex flex-wrap gap-1">
              {write.state === 'draft'
                ? onOpenRecord && <Button type="button" variant="outline" size="sm" onClick={() => onOpenRecord(write.recordId)}>Open record</Button>
                : <Button type="button" variant="outline" size="sm" onClick={() => edits.retry(write)}>
                  {write.state === 'conflict' ? 'Apply my edit' : 'Retry'}
                </Button>}
              <Button type="button" variant="ghost" size="sm" onClick={() => edits.dismiss(write)}>
                {write.state === 'conflict' ? 'Keep current value' : 'Discard edit'}
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
