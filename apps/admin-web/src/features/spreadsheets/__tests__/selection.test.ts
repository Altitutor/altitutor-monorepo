import { formatFormulaReference, formulaReferenceSpan, rangeBounds } from '../selection';

describe('workbook range and reference selection', () => {
  const range = { anchor: { row: 5, column: 4 }, extent: { row: 2, column: 2 } };

  it('normalizes the corners of a reverse drag', () => {
    expect(rangeBounds(range)).toEqual({ firstRow: 2, lastRow: 5, firstColumn: 2, lastColumn: 4 });
    expect(formatFormulaReference(range, 'Sheet 1', false)).toBe('B2:D5');
    expect(formatFormulaReference(range, "O'Brien's Plan", true)).toBe("'O''Brien''s Plan'!B2:D5");
  });

  it('accepts a formula argument and replaces an explicitly selected reference', () => {
    expect(formulaReferenceSpan('=SUM(', 5, 5)).toEqual({ start: 5, end: 5 });
    expect(formulaReferenceSpan('=SUM(A1:B2)', 5, 10)).toEqual({ start: 5, end: 10 });
    const formula = "=SUM('O''Brien'!A1:B2)";
    expect(formulaReferenceSpan(formula, 5, formula.length - 1)).toEqual({ start: 5, end: formula.length - 1 });
  });

  it('does not insert a reference immediately before an existing operand', () => {
    expect(formulaReferenceSpan('=SUM(A1)', 5, 5)).toBeNull();
    expect(formulaReferenceSpan('=SUM(  $A$1)', 5, 5)).toBeNull();
    expect(formulaReferenceSpan('=SUM(2*A1)', 5, 5)).toBeNull();
    expect(formulaReferenceSpan('=SUM(MAX(A1))', 5, 5)).toBeNull();
    expect(formulaReferenceSpan('=SUM("value")', 5, 5)).toBeNull();
    expect(formulaReferenceSpan('=SUM( )', 5, 5)).toEqual({ start: 5, end: 5 });
  });

  it('leaves complete formulas, numbers and caret positions inside text alone', () => {
    expect(formulaReferenceSpan('=5+3', 4, 4)).toBeNull();
    expect(formulaReferenceSpan('=SUM("a+', 8, 8)).toBeNull();
    expect(formulaReferenceSpan('=SUM(9)', 5, 6)).toBeNull();
    expect(formulaReferenceSpan('a+', 2, 2)).toBeNull();
  });
});
