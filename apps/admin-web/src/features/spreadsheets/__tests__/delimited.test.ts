import { readDelimitedCells, workbookTsvField } from '../delimited';

it.each(['line one\nline two', 'before\tafter', '"verbatim"', 'tab\tand "quote"'])(
  'pastes a copied single cell containing %j without spilling into adjacent cells',
  (value) => expect(readDelimitedCells(workbookTsvField(value, true), '\t')).toEqual([[value]]),
);
