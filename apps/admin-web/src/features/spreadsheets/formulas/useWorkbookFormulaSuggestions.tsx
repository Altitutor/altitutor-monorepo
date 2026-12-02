'use client';

import type { CompletionContext } from '@ironcalc/wasm';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/shared/utils';

const functions = [
  'SUM', 'AVERAGE', 'COUNT', 'MIN', 'MAX', 'IF', 'IFERROR', 'ROUND', 'SUMIF', 'SUMIFS', 'COUNTIF', 'COUNTIFS',
  'AVERAGEIF', 'AVERAGEIFS', 'COUNTA', 'COUNTBLANK', 'PRODUCT', 'SUBTOTAL', 'ABS', 'ROUNDUP', 'ROUNDDOWN', 'MOD',
  'AND', 'OR', 'NOT', 'IFS', 'SWITCH', 'ISBLANK', 'ISNUMBER', 'ISTEXT', 'VLOOKUP', 'HLOOKUP', 'XLOOKUP',
  'INDEX', 'MATCH', 'XMATCH', 'LEFT', 'RIGHT', 'MID', 'LEN', 'LOWER', 'UPPER', 'TRIM', 'TEXT', 'CONCAT', 'TEXTJOIN',
  'FIND', 'SEARCH', 'SUBSTITUTE', 'VALUE', 'TODAY', 'NOW', 'DATE', 'YEAR', 'MONTH', 'DAY', 'WEEKDAY',
  'SORT', 'FILTER', 'UNIQUE', 'SEQUENCE',
] as const;

type FormulaSurface = 'inline' | 'bar';
type Suggestions = { surface: FormulaSurface; input: HTMLInputElement; rectangle: DOMRect; text: string; start: number; end: number; matches: string[] };

export function useWorkbookFormulaSuggestions(
  request: (text: string, cursor: number, receive: (data: CompletionContext) => void) => (() => void) | undefined,
  replace: (value: string) => void,
) {
  const id = useId();
  const cleanup = useRef<(() => void) | undefined>(undefined);
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const [index, setIndex] = useState(0);
  useEffect(() => () => cleanup.current?.(), []);

  function dismiss() {
    cleanup.current?.();
    cleanup.current = undefined;
    setSuggestions(null);
  }

  function update(input: HTMLInputElement, surface: FormulaSurface) {
    dismiss();
    const text = input.value;
    const end = input.selectionEnd ?? text.length;
    if (!text.startsWith('=') || end !== input.selectionStart || !/[A-Za-z.]$/u.test(text.slice(0, end))) return;
    cleanup.current = request(text, [...text.slice(0, end)].length, (context) => {
      if (document.activeElement !== input || input.value !== text || input.selectionEnd !== end) return;
      const name = context.expecting.find((token) => typeof token === 'object' && 'FunctionName' in token);
      if (!name || typeof name !== 'object' || !('FunctionName' in name)) return;
      const matches = functions.filter((candidate) => candidate.startsWith(name.FunctionName.toUpperCase())).slice(0, 8);
      if (!matches.length) return;
      setIndex(0);
      setSuggestions({ surface, input, rectangle: input.getBoundingClientRect(), text, end, start: [...text].slice(0, context.replace_from + 1).join('').length, matches });
    });
  }

  function accept(current: Suggestions, name: string) {
    const { input, text, start, end } = current;
    if (input.value !== text || input.selectionEnd !== end) { dismiss(); return; }
    const suffix = text.slice(end);
    const hasParenthesis = suffix.startsWith('(');
    const value = text.slice(0, start) + name + (hasParenthesis ? '' : '(') + suffix;
    const caret = start + name.length + 1;
    dismiss();
    replace(value);
    window.requestAnimationFrame(() => {
      if (input.isConnected && document.activeElement === input && input.value === value) input.setSelectionRange(caret, caret);
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!suggestions || suggestions.input !== event.currentTarget || event.nativeEvent.isComposing
      || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      dismiss();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setIndex((current) => (current + step + suggestions.matches.length) % suggestions.matches.length);
    } else if (!event.shiftKey && (event.key === 'Tab' || event.key === 'Enter')) {
      event.preventDefault();
      accept(suggestions, suggestions.matches[index]);
    }
  }

  function inputProps(surface: FormulaSurface) {
    if (!suggestions || suggestions.surface !== surface) return {};
    return { role: 'combobox', 'aria-expanded': true, 'aria-autocomplete': 'list' as const, 'aria-controls': id,
      'aria-activedescendant': `${id}-${index}` };
  }

  const bounds = suggestions?.rectangle;
  const atBottom = bounds && bounds.bottom + 245 > window.innerHeight && bounds.top >= 245;
  const popup = suggestions && bounds && createPortal(
    <ul id={id} role="listbox" aria-label="Formula suggestions"
      className="fixed z-[100] max-h-60 w-52 overflow-auto rounded-md border bg-popover p-1 text-sm shadow-lg"
      style={{ left: Math.max(4, Math.min(bounds.left, window.innerWidth - 215)),
        top: atBottom ? undefined : bounds.bottom + 4, bottom: atBottom ? window.innerHeight - bounds.top + 4 : undefined }}>
      {suggestions.matches.map((name, position) => (
        <li key={name} id={`${id}-${position}`} role="option" aria-selected={index === position}
          className={cn('cursor-pointer rounded-sm px-2 py-1 font-mono hover:bg-accent', index === position && 'bg-accent')}
          onMouseDown={(event) => event.preventDefault()} onClick={() => accept(suggestions, name)}>{name}</li>
      ))}
    </ul>, document.body);
  return { dismiss, update, onKeyDown, inputProps, popup };
}
