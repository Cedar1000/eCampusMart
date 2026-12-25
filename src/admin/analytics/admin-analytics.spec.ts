import { lagosRange, periodStarts } from './admin-analytics.service';
import { csvCell, toCsv } from './admin-exports.service';

describe('marketplace numbers', () => {
  it('turns Lagos days into the instants they start and end at', () => {
    const range = lagosRange('2026-12-01', '2026-12-03');
    expect(range.startsAt.toISOString()).toBe('2026-11-30T23:00:00.000Z');
    expect(range.endsAt.toISOString()).toBe('2026-12-03T23:00:00.000Z');
  });

  it('refuses a backwards or too long range', () => {
    expect(() => lagosRange('2026-12-05', '2026-12-01')).toThrow();
    expect(() => lagosRange('2025-01-01', '2026-12-31')).toThrow();
  });

  it('starts weeks on Monday and months on the 1st', () => {
    expect(periodStarts('2026-12-01', '2026-12-03', 'day')).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
    ]);
    expect(periodStarts('2026-12-01', '2026-12-10', 'week')).toEqual([
      '2026-11-30',
      '2026-12-07',
    ]);
    expect(periodStarts('2026-11-15', '2027-01-02', 'month')).toEqual([
      '2026-11-01',
      '2026-12-01',
      '2027-01-01',
    ]);
  });
});

describe('CSV exports', () => {
  it('quotes commas, quotes and new lines', () => {
    expect(csvCell('Ada, "the seller"')).toBe('"Ada, ""the seller"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(450000)).toBe('450000');
  });

  it('never lets a cell run as a spreadsheet formula', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+234803')).toBe("'+234803");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
  });

  it('writes a header row then one row per item', () => {
    expect(toCsv(['id', 'amountKobo'], [{ id: 'a', amountKobo: 1 }])).toBe(
      'id,amountKobo\na,1\n',
    );
  });
});
