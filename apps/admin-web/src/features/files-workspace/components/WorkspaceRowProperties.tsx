import { Badge } from '@altitutor/ui';
import { cn } from '@/shared/utils';
import { workspaceDateLabel, workspaceDateTitle, type WorkspaceTopicLabel } from '../catalog';

export function WorkspaceRowProperties({ createdAt, updatedAt, topics = [], visible, grid }: {
  createdAt: string | null;
  updatedAt: string | null;
  topics?: WorkspaceTopicLabel[];
  visible: string[];
  grid: boolean;
}) {
  const details = [
    { key: 'created_at', label: 'Date added', value: createdAt },
    { key: 'updated_at', label: 'Date modified', value: updatedAt },
  ].filter(({ key, value }) => value && visible.includes(key));
  const showTopics = visible.includes('topics') && topics.length > 0;
  if (!details.length && !showTopics) return null;

  return (
    <span className={cn('flex min-w-0 items-center gap-2 text-xs font-normal text-muted-foreground',
      grid && 'mt-1 flex-wrap')}>
      {showTopics && <span className={cn('flex min-w-0 items-center gap-1', grid && 'basis-full flex-wrap')}>
        {topics.slice(0, grid ? 2 : 1).map(({ id, name }) =>
          <Badge key={id} variant="secondary" className="min-w-0 max-w-28" title={name}><span className="truncate">{name}</span></Badge>,
        )}
        {topics.length > (grid ? 2 : 1) && <Badge variant="outline" className="shrink-0" title={topics.map(({ name }) => name).join(', ')}>
          +{topics.length - (grid ? 2 : 1)}
        </Badge>}
      </span>}
      {details.map(({ key, label, value }) => value && <span key={key}
        className={cn('shrink-0 whitespace-nowrap', !grid && 'ml-auto text-right')}>
        {details.length > 1 && <span className="mr-1">{key === 'created_at' ? 'Added' : 'Modified'}</span>}
        <time dateTime={value} title={`${label}: ${workspaceDateTitle(value)}`} className="tabular-nums">{workspaceDateLabel(value)}</time>
      </span>)}
    </span>
  );
}
