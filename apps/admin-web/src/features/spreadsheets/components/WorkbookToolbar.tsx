'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlignCenter, AlignLeft, AlignRight, Baseline, Bold, ChevronDown, ChevronUp, Hash, Italic, PaintBucket,
  Search, Strikethrough, Underline, X,
} from 'lucide-react';
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
  Input, Tooltip, TooltipContent, TooltipTrigger,
} from '@altitutor/ui';
import { cn } from '@/shared/utils';
import { workbookCellColors, workbookNumberFormats, type WorkbookCellFormat } from '../cell-format';
import { workbookCellKey, type CellAddress } from '../selection';
import type { WorkbookCell } from '../types';
import { WorkbookIconButton } from './WorkbookControls';

const marks = [
  { key: 'bold', label: 'Bold', icon: Bold },
  { key: 'italic', label: 'Italic', icon: Italic },
  { key: 'underline', label: 'Underline', icon: Underline },
  { key: 'strike', label: 'Strikethrough', icon: Strikethrough },
] as const;

const alignments = [
  { key: 'left', label: 'Align left', icon: AlignLeft },
  { key: 'center', label: 'Align center', icon: AlignCenter },
  { key: 'right', label: 'Align right', icon: AlignRight },
] as const;

const button = 'size-8 shrink-0 aria-pressed:bg-muted';

function FormattingMenu({ label, icon, children, disabled }: {
  label: string; icon: ReactNode; children: ReactNode; disabled: boolean;
}) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button aria-label={label} disabled={disabled} variant="ghost" size="icon" className={button}>
              {icon}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" collisionPadding={8}
        className="max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ColorMenu({ kind, selected, disabled, change }: {
  kind: 'fill' | 'color'; selected?: string; disabled: boolean; change: (patch: WorkbookCellFormat) => void;
}) {
  const label = kind === 'fill' ? 'Cell fill' : 'Text colour';
  const Icon = kind === 'fill' ? PaintBucket : Baseline;
  return (
    <FormattingMenu label={label} disabled={disabled} icon={<span className="relative block size-4">
      <Icon className="size-4" />
      {selected && <span aria-hidden className="absolute -bottom-0.5 inset-x-0 h-1 rounded-sm border border-black/25"
        style={{ backgroundColor: selected }} />}
    </span>}>
      <DropdownMenuRadioGroup value={selected ?? ''} onValueChange={(value) => change({ [kind]: value || undefined })}>
        <DropdownMenuRadioItem value="">{kind === 'fill' ? 'No fill' : 'Automatic colour'}</DropdownMenuRadioItem>
        {workbookCellColors.map(({ label: colorLabel, value, ink }) => (
          <DropdownMenuRadioItem key={value} value={kind === 'fill' ? value : ink}>
            <span aria-hidden className="size-4 shrink-0 rounded-sm border" style={{ backgroundColor: kind === 'fill' ? value : ink }} />
            {colorLabel}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </FormattingMenu>
  );
}

export function WorkbookToolbar({ format, disabled, searchOpen, onSearchOpen, onSearchClose, changeFormat, cells, values, selectMatch }: {
  format: WorkbookCellFormat; disabled: boolean; searchOpen: boolean; onSearchOpen: () => void; onSearchClose: () => void;
  changeFormat: (patch: WorkbookCellFormat) => void; cells: WorkbookCell[]; values: Readonly<Record<string, string>>;
  selectMatch: (address: CellAddress) => boolean;
}) {
  return (
    <div role="toolbar" aria-label="Spreadsheet tools" className="flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-2">
      <FormattingMenu label="Cell format" disabled={disabled} icon={<Hash className="size-4" />}>
        <DropdownMenuRadioGroup value={format.kind ?? 'general'} onValueChange={(value) => {
          const kind = workbookNumberFormats.find(({ id }) => id === value)?.id;
          if (kind) changeFormat({ kind: kind === 'general' ? undefined : kind });
        }}>
          {workbookNumberFormats.map(({ id, label, sample }) => (
            <DropdownMenuRadioItem key={id} value={id} className="min-w-52">
              {label}
              <span aria-hidden className="ml-auto whitespace-nowrap text-xs text-muted-foreground">{sample}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </FormattingMenu>
      <ColorMenu kind="fill" selected={format.fill} disabled={disabled} change={changeFormat} />
      <span aria-hidden className="mx-1 h-5 w-px bg-border" />
      {marks.map(({ key, label, icon: Icon }) => (
        <WorkbookIconButton key={key} label={label} className={button} disabled={disabled} pressed={Boolean(format[key])}
          onClick={() => changeFormat({ [key]: format[key] ? undefined : true })}><Icon className="size-4" /></WorkbookIconButton>
      ))}
      <ColorMenu kind="color" selected={format.color} disabled={disabled} change={changeFormat} />
      <FormattingMenu label="Text alignment" disabled={disabled} icon={<AlignLeft className="size-4" />}>
        <DropdownMenuRadioGroup value={format.align ?? ''} onValueChange={(value) => {
          changeFormat({ align: alignments.find(({ key }) => key === value)?.key });
        }}>
          <DropdownMenuRadioItem value="">Automatic alignment</DropdownMenuRadioItem>
          {alignments.map(({ key, label, icon: Icon }) => (
            <DropdownMenuRadioItem key={key} value={key}><Icon className="size-4" />{label}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </FormattingMenu>
      <div className="ml-auto flex min-w-0 items-center">
        {searchOpen
          ? <WorkbookFind cells={cells} values={values} selectMatch={selectMatch} close={onSearchClose} />
          : <WorkbookIconButton label="Find in sheet" className={button} onClick={onSearchOpen}><Search className="size-4" /></WorkbookIconButton>}
      </div>
    </div>
  );
}

function findCells(cells: WorkbookCell[], values: Readonly<Record<string, string>>, term: string) {
  const query = term.trim().toLocaleLowerCase();
  if (!query) return [];
  return cells.filter((cell) => cell.input && [cell.input, values[workbookCellKey(cell)]]
    .some((value) => value?.toLocaleLowerCase().includes(query)));
}

function WorkbookFind({ cells, values, selectMatch, close }: {
  cells: WorkbookCell[]; values: Readonly<Record<string, string>>;
  selectMatch: (address: CellAddress) => boolean; close: () => void;
}) {
  const [term, setTerm] = useState('');
  const [current, setCurrent] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const results = useMemo(() => findCells(cells, values, term), [cells, values, term]);
  const currentIndex = results.findIndex((cell) => workbookCellKey(cell) === current);

  function choose(cell: WorkbookCell | undefined) {
    if (!cell || !selectMatch(cell)) { setCurrent(null); return; }
    setCurrent(workbookCellKey(cell));
  }

  function navigate(delta: -1 | 1) {
    if (!results.length) return;
    const next = currentIndex < 0 ? (delta === 1 ? 0 : results.length - 1) : (currentIndex + delta + results.length) % results.length;
    choose(results[next]);
  }

  return (
    <div role="search" className="flex min-w-0 items-center rounded-md border bg-background">
      <Input ref={input} autoFocus type="search" aria-label="Find in sheet" value={term} placeholder="Find in sheet"
        className="h-8 w-36 min-w-0 border-0 bg-transparent focus-visible:ring-0 [&::-webkit-search-cancel-button]:hidden"
        onChange={(event) => {
          const text = event.target.value;
          setTerm(text);
          choose(findCells(cells, values, text)[0]);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') { event.preventDefault(); navigate(event.shiftKey ? -1 : 1); }
          if (event.key === 'Escape') { event.preventDefault(); close(); }
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') { event.preventDefault(); input.current?.select(); }
        }} />
      {term.trim() && <span role="status" className={cn('shrink-0 px-1 text-xs tabular-nums text-muted-foreground', !results.length && 'text-destructive')}>
        {results.length ? `${Math.max(currentIndex + 1, 1)} of ${results.length}` : 'No matches'}
      </span>}
      <WorkbookIconButton label="Previous match" className="size-7" disabled={!results.length} onClick={() => navigate(-1)}><ChevronUp className="size-4" /></WorkbookIconButton>
      <WorkbookIconButton label="Next match" className="size-7" disabled={!results.length} onClick={() => navigate(1)}><ChevronDown className="size-4" /></WorkbookIconButton>
      <WorkbookIconButton label="Close find" className="size-7" onClick={close}><X className="size-4" /></WorkbookIconButton>
    </div>
  );
}
