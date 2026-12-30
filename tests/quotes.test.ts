import { describe, expect, test } from 'vitest';
import { findQuote, hasNumber, hasText } from '@/lib/ai/quotes';

describe('findQuote', () => {
  test('returns the exact position in the note', () => {
    expect(findQuote('No fever. HR 72.', 'HR 72')).toEqual({ text: 'HR 72', start: 10, end: 15 });
  });
  test('line breaks and extra spaces do not matter, and the note text is what is kept', () => {
    expect(findQuote('BP\n  140/90', 'BP 140/90')).toEqual({ text: 'BP\n  140/90', start: 0, end: 11 });
  });
  test.each(['HR 73', '', '   '])('a quote that is not in the note (%j) is not found', (quote) => {
    expect(findQuote('HR 72', quote)).toBeUndefined();
  });
  test('special characters are treated as plain text', () => {
    expect(findQuote('K+ (3.5)', 'K+ (3.5)')?.start).toBe(0);
    expect(findQuote('K+ 345', '3.5')).toBeUndefined();
  });
});

test.each([
  ['BP 140/90', 90, true],
  ['BP 140/90', 14, false],
  ['WBC 11,200', 11200, true],
  ['dose .5 mg', 0.5, true],
  ['dose 5.0 mg', 5, true],
  ['dose 2.5 mg', 5, false],
  ['base excess -3', -3, true],
  ['base excess 3', -3, false],
  ['heart rate normal', 72, false],
])('hasNumber(%j, %d) is %s', (quote, value, expected) => {
  expect(hasNumber(quote, value)).toBe(expected);
});

test.each([
  ['metformin 500mg', 'mg', true],
  ['Metformin 500 MG BID', 'mg', true],
  ['metformin 500', 'mg', false],
  ['T 38.5 with cough', 'C', false],
  ['RR 16/min', '/min', true],
  ['SpO2 98%', '%', true],
])('hasText(%j, %j) is %s', (quote, text, expected) => {
  expect(hasText(quote, text)).toBe(expected);
});
