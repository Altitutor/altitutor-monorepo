'use client';

// Throwaway prototype for comparing where workbook and database context lives.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Check, ChevronRight, Columns3, FileSpreadsheet, Filter, Plus, SlidersHorizontal, Table2 } from 'lucide-react';
import { Badge, Button, Input } from '@altitutor/ui';
import { adminPageHeaderClass } from '@/shared/components/adminPageHeaderStyle';
import { cn } from '@/shared/utils';

type Editor = 'database' | 'workbook';
type Variant = 'table' | 'sidebar';

const exampleRecords = [
  ['Anita Singh', 'New', 'Year 11', '02 Dec 2026'],
  ['Jordan Lee', 'Contacted', 'Year 12', '01 Dec 2026'],
  ['Mia Patel', 'New', 'Year 10', '01 Dec 2026'],
  ['Isaac Wong', 'Booked', 'Year 11', '29 Nov 2026'],
  ['Ella Jones', 'Contacted', 'Year 12', '28 Nov 2026'],
];
const exampleCells = [
  ['', 'Physics', 'Chemistry', 'Methods', 'Total'],
  ['Week 1', '12', '8', '15', '=SUM(B2:D2)'],
  ['Week 2', '14', '9', '14', '=SUM(B3:D3)'],
  ['Week 3', '15', '10', '15', '=SUM(B4:D4)'],
  ['Week 4', '15', '11', '13', '=SUM(B5:D5)'],
  ['', '', '', '', ''],
  ['', '', '', '', ''],
  ['', '', '', '', ''],
  ['', '', '', '', ''],
];

export function WorkspaceEditorPrototype({ editor, variant }: { editor: Editor; variant: Variant }) {
  const router = useRouter();
  const workbook = editor === 'workbook';
  const sidebar = variant === 'sidebar';
  const prototypeHref = (mode: Editor, layout: Variant) => `/files/editor-prototype?editor=${mode}&variant=${layout}`;
  const changeVariant = () => router.replace(prototypeHref(editor, sidebar ? 'table' : 'sidebar'));
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      if (event.target instanceof HTMLElement && event.target.closest('input,textarea,[contenteditable],td,th,button')) return;
      router.replace(`/files/editor-prototype?editor=${editor}&variant=${sidebar ? 'table' : 'sidebar'}`);
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [editor, router, sidebar]);
  const [records, setRecords] = useState(exampleRecords);
  const [sheets, setSheets] = useState({ Overview: exampleCells, Targets: exampleCells.map(row => row.map(() => '')) });
  const [sheet, setSheet] = useState<keyof typeof sheets>('Overview');
  const [view, setView] = useState('All records');
  const [record, setRecord] = useState<number | null>(null);
  const [address, setAddress] = useState({ row: 1, column: 4 });
  const cells = sheets[sheet];
  const title = workbook ? 'Term 4 tutoring plan' : 'Tutoring enquiries';
  const Icon = workbook ? FileSpreadsheet : Table2;
  const labels = ['Name', 'Status', 'Year level', 'Submitted'];
  const views = ['All records', 'New enquiries', 'Form responses'];
  const currentCell = cells[address.row]?.[address.column] ?? '';
  const cellAddress = `${String.fromCharCode(65 + address.column)}${address.row + 1}`;
  const setCell = (value: string) => setSheets(previous => ({
    ...previous,
    [sheet]: previous[sheet].map((row, ri) => ri === address.row
      ? row.map((cell, ci) => ci === address.column ? value : cell) : row),
  }));
  const setField = (index: number, value: string) =>
    setRecords(previous => previous.map((row, ri) => ri === record
      ? row.map((cell, ci) => ci === index ? value : cell) : row));
  const fields = record === null ? null : records[record];

  function viewButtons(vertical: boolean) {
    const choices = workbook ? (Object.keys(sheets) as (keyof typeof sheets)[]) : views;
    const selected = workbook ? sheet : view;
    return (
      <div className={cn('flex gap-1', vertical ? 'flex-col items-stretch' : 'items-center')}>
        {choices.map(choice => (
          <Button key={choice} size="sm" variant={selected === choice ? 'secondary' : 'ghost'}
            className={cn(vertical && 'justify-start')} aria-pressed={selected === choice}
            onClick={() => workbook ? setSheet(choice as keyof typeof sheets) : setView(choice)}>
            {choice}
          </Button>
        ))}
      </div>
    );
  }

  function recordGrid() {
    return (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              {labels.map(label => <th key={label} scope="col" className="border-b px-4 py-3 font-medium">{label}</th>)}
              <th aria-label="Open record" className="w-12 border-b" />
            </tr>
          </thead>
          <tbody>
            {records.map((row, index) => view === 'New enquiries' && row[1] !== 'New' ? null : (
              <tr key={index} className={cn('hover:bg-muted/50', record === index && 'bg-secondary/50')}>
                {row.map((value, col) => (
                  <td key={col} className="border-b px-4 py-3">
                    {col === 1 ? <Badge variant={value === 'New' ? 'default' : 'secondary'}>{value}</Badge> : value}
                  </td>
                ))}
                <td className="border-b pr-2">
                  <Button size="icon" variant="ghost" aria-label={`Open ${row[0]}`} onClick={() => setRecord(index)}>
                    <ChevronRight className="size-4" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Button className="m-3" variant="ghost" size="sm"
          onClick={() => { setRecords(previous => [...previous, ['New enquiry', 'New', '', '']]); setRecord(records.length); }}>
          <Plus className="size-4" /> Add record
        </Button>
      </div>
    );
  }

  function spreadsheetGrid() {
    return (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[35rem] table-fixed text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr><th aria-label="Row" className="w-11 border-b border-r" />
              {['A', 'B', 'C', 'D', 'E'].map(column => <th key={column} scope="col" className="border-b border-r py-2 font-medium">{column}</th>)}
            </tr>
          </thead>
          <tbody>
            {cells.map((row, ri) => (
              <tr key={ri}>
                <th scope="row" className="border-b border-r bg-muted/50 text-xs font-medium text-muted-foreground">{ri + 1}</th>
                {row.map((value, ci) => {
                  const selected = address.row === ri && address.column === ci;
                  const display = value.startsWith('=SUM(') ? row.slice(1, 4).reduce((sum, input) => sum + (Number(input) || 0), 0) : value;
                  return <td key={ci} className={cn('border-b border-r p-0', selected && 'bg-primary/10 ring-1 ring-inset ring-primary')}>
                    <button type="button" className={cn('h-9 w-full truncate px-3 text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', ci > 0 && ri > 0 && 'text-right')}
                      aria-label={`${String.fromCharCode(65 + ci)}${ri + 1}${value ? `: ${display}` : ''}`} onClick={() => setAddress({ row: ri, column: ci })}>
                      {display}
                    </button>
                  </td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const recordAside = (
    <div className="space-y-4 p-4">
      {fields ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{fields[0]}</h2>
            <Button size="sm" variant="ghost" onClick={() => setRecord(null)}>Close</Button>
          </div>
          {labels.map((label, index) => (
            <label key={label} className="block space-y-1.5 text-xs font-medium text-muted-foreground">
              <span>{label}</span>
              <Input value={fields[index]} onChange={event => setField(index, event.target.value)} />
            </label>
          ))}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {view === 'Form responses' ? 'Responses from the linked enrolment enquiry form appear here.' : 'Open a record to see its fields.'}
        </p>
      )}
    </div>
  );
  return (
    <main className="flex min-h-full flex-col bg-background">
      <header className={adminPageHeaderClass}>
        <div className="flex min-w-0 items-center gap-3 text-sm">
          <Link href="/files" className="text-muted-foreground hover:text-foreground">Files</Link>
          <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <h1 className="truncate font-semibold">{title}</h1>
        </div>
        <span className="flex items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground"><Check className="size-3.5" /> Saved</span>
      </header>
      <div className="flex min-h-0 flex-1 max-md:flex-col">
        {sidebar && <aside className="w-44 shrink-0 space-y-3 border-r bg-muted/20 p-3 max-md:w-auto max-md:border-b">
          <p className="px-2 pt-1 text-xs font-medium text-muted-foreground">{workbook ? 'Worksheets' : 'Saved views'}</p>
          {viewButtons(true)}
        </aside>}
        <section className="min-w-0 flex-1">
          {workbook ? (
            <>
              <div className="flex items-center gap-3 border-b px-3 py-2">
                <span className="w-11 text-center text-sm font-medium">{cellAddress}</span>
                <span className="text-sm italic text-muted-foreground">fx</span>
                <Input aria-label="Cell input" value={currentCell} onChange={event => setCell(event.target.value)} />
              </div>
              {spreadsheetGrid()}
              {!sidebar && <div className="border-b px-3 py-2">{viewButtons(false)}</div>}
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
                {sidebar ? <h2 className="px-2 text-sm font-medium">{view}</h2> : viewButtons(false)}
                <Button size="sm" variant="outline" onClick={() => setView(view === 'New enquiries' ? 'All records' : 'New enquiries')}>
                  <Filter className="size-4" /> Filter new
                </Button>
              </div>
              {recordGrid()}
            </>
          )}
        </section>
        {(sidebar || (record !== null && !workbook)) && <aside className="w-60 shrink-0 border-l max-lg:w-48 max-md:w-auto max-md:border-t">
          {workbook ? <div className="space-y-3 p-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><SlidersHorizontal className="size-4" /> Selection</h2>
            <dl className="grid grid-cols-2 gap-y-2 text-sm"><dt className="text-muted-foreground">Cell</dt><dd>{cellAddress}</dd>
              <dt className="text-muted-foreground">Formula</dt><dd className="break-all">{currentCell.startsWith('=') ? currentCell : 'None'}</dd>
            </dl>
          </div> : recordAside}
        </aside>}
      </div>
      <nav aria-label="Prototype options" className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border bg-foreground px-2 py-1.5 text-background shadow-lg">
        <Button type="button" aria-label="Previous design" size="icon" variant="ghost" className="size-7" onClick={changeVariant}>
          <ArrowLeft className="size-4" />
        </Button>
        <span className="whitespace-nowrap px-2 text-xs font-medium">{sidebar ? 'Context sidebars' : 'Table first'}</span>
        <Button type="button" aria-label="Next design" size="icon" variant="ghost" className="size-7" onClick={changeVariant}>
          <ArrowRight className="size-4" />
        </Button>
        <span className="ml-1 border-l border-background/30 px-2">
          <Link className="inline-flex items-center gap-1 whitespace-nowrap text-xs hover:underline" href={prototypeHref(workbook ? 'database' : 'workbook', variant)}>
            <Columns3 className="size-3" /> {workbook ? 'Database' : 'Spreadsheet'}
          </Link>
        </span>
      </nav>
    </main>
  );
}
