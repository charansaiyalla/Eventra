import { describe, expect, it } from 'vitest';

import { csvCell, paiseToDecimal, toCsv } from '../../src/utils/csv.js';

describe('csv', () => {
  it('neutralises spreadsheet formulas', () => {
    for (const evil of ['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\tcmd', '\rcmd']) {
      expect(csvCell(evil).replace(/^"/, '').startsWith("'")).toBe(true);
    }
    expect(csvCell('Alice')).toBe('Alice');
  });

  it('quotes separators, quotes and newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(-1250)).toBe('-1250'); // our own numbers are not prefixed
  });

  it('builds a BOM-prefixed CRLF document', () => {
    const doc = toCsv(['a', 'b'], [[1, '=x']]);
    expect(doc).toBe("﻿a,b\r\n1,'=x\r\n");
  });

  it('formats paise without floating point', () => {
    expect(paiseToDecimal(149_950)).toBe('1499.50');
    expect(paiseToDecimal(5)).toBe('0.05');
    expect(paiseToDecimal(-49_900)).toBe('-499.00');
    expect(paiseToDecimal(0)).toBe('0.00');
  });
});
