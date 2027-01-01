import { describe, expect, it } from 'vitest';
import { readTable } from '../src/modules/imports/read-table.ts';
import { makeZip } from './helpers/zip.ts';

const csv = (text: string | Buffer) => readTable('csv', Buffer.from(text));

describe('a CSV file', () => {
  it('may have commas, quotes, line breaks and Hindi names in its cells', () => {
    const text = [
      'Name,Note',
      '"Verma, आशा","said ""hello""\nand left"',
      'सुनीता देवी ,plain',
      '',
      ',',
      '"",x',
    ].join('\r\n');
    expect(csv(text)).toEqual({
      header: ['Name', 'Note'],
      rows: [
        ['Verma, आशा', 'said "hello"\nand left'],
        ['सुनीता देवी', 'plain'],
        ['', 'x'],
      ],
    });
  });

  it.each([
    ['semicolons', 'a;b\n1,5;2'],
    ['tabs', 'a\tb\n1,5\t2'],
    ['commas and a sign at the start', '\uFEFFa,b\n"1,5",2'],
    ['old line ends', 'a,b\r"1,5",2\r'],
    ['a semicolon in a quoted name', '"a",b\n"1,5",2'],
    ['UTF-16 from Excel', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('a\tb\n1,5\t2', 'utf16le')])],
  ])('may be written with %s', (_label, text) => {
    expect(csv(text)).toEqual({ header: ['a', 'b'], rows: [['1,5', '2']] });
  }); // prettier-ignore

  it('has as many cells in a row as there are columns', () => {
    expect(csv('a,,c\n1\n1,2,3,4').rows).toEqual([['1', '', ''], ['1', '2', '3']]); // prettier-ignore
    expect(csv('a,,c,,\n1').header).toEqual(['a', 'Column 2', 'c']);
  });

  it.each([
    ['only names', 'a,b\n', /no rows/],
    ['nothing', '\n\n', /no rows/],
    ['too many rows', `a\n${'x\n'.repeat(20_001)}`, /more than 20,000 rows/],
    ['too many columns', `${'a,'.repeat(61)}b\n1`, /more than 60 columns/],
    ['a quote that never ends', `a\n"${'x\n'.repeat(2000)}`, /Is a quote missing/],
  ])('is refused with %s', (_label, text, problem) => {
    expect(() => csv(text)).toThrow(problem);
  });
});

describe('an Excel file', () => {
  const workbook = (sheet: string, more: Record<string, string> = {}) =>
    makeZip({
      '[Content_Types].xml': '<Types/>',
      'xl/workbook.xml':
        '<workbook xmlns:r="r"><sheets><sheet name="Old" state="hidden" r:id="rId1"/><sheet name="Guests" r:id="rId2"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
      'xl/worksheets/sheet1.xml': '<worksheet/>',
      'xl/worksheets/sheet2.xml': `<?xml version="1.0"?><worksheet><sheetData>${sheet}</sheetData></worksheet>`,
      ...more,
    });
  const read = (...args: Parameters<typeof workbook>) => readTable('xlsx', workbook(...args));

  it('gives the texts of its first visible sheet', () => {
    const sharedStrings =
      '<sst><si><t>Name</t></si><si><r><t>आशा </t></r><r><t xml:space="preserve">&amp; Co</t></r><rPh><t>reading</t></rPh></si><si/></sst>';
    expect(
      read(
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Phone &#x928;</t></is></c></row>' +
          '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" s="0"/><c r="C2"><v>9.87654321E9</v></c></row>' +
          '<row r="3"/><x:row r="4"><x:c r="A4" t="str"><x:f>1+1</x:f><x:v>two</x:v></x:c><x:c r="C4"><x:v>1.5</x:v></x:c></x:row>',
        { 'xl/sharedStrings.xml': sharedStrings },
      ),
    ).toEqual({
      header: ['Name', 'Column 2', 'Phone न'],
      rows: [
        ['आशा & Co', '', '9876543210'],
        ['two', '', '1.5'],
      ],
    });
  });

  it('gives dates and times as they are, not as numbers', () => {
    const styles =
      '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="[Red]0.0&quot; days&quot;"/></numFmts>' +
      '<cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="20"/><xf numFmtId="22"/><xf numFmtId="165"/></cellXfs></styleSheet>';
    const cell = (style: number, value: string) => `<c s="${style}"><v>${value}</v></c>`;
    const row = `<row>${cell(1, '46447')}${cell(2, '0.37499999999999994')}${cell(3, '46447.395833333336')}${cell(4, '46447')}</row>`;
    const names = '<row><c><v>1</v></c><c><v>2</v></c><c><v>3</v></c><c><v>4</v></c></row>';
    expect(read(names + row, { 'xl/styles.xml': styles }).rows).toEqual([
      ['2027-03-01', '09:00', '2027-03-01 09:30', '46447'],
    ]);
  });

  it('is not made huge by one cell far to the right', () => {
    const sheet = '<row r="1"><c r="A1"><v>1</v></c></row><row><c r="A2"><v>5</v></c><c r="XFD2"><v>1</v></c></row>'; // prettier-ignore
    expect(read(sheet)).toEqual({ header: ['1'], rows: [['5']] });
  });

  it('cannot make the reader expand anything', () => {
    const bomb = '<!DOCTYPE x [<!ENTITY a "aaaa">]>';
    const sheet = '<row><c t="str"><v>n</v></c></row><row><c t="str"><v>&a;</v></c></row>';
    const file = workbook(sheet, {
      'xl/worksheets/sheet2.xml': `${bomb}<worksheet>${sheet}</worksheet>`,
    });
    expect(readTable('xlsx', file).rows).toEqual([['&a;']]);
  });
});

it('reads 10,000 rows in a moment', () => {
  const text = `name,email\n${Array.from({ length: 10_000 }, (_, n) => `"Guest, ${n}",g${n}@example.test`).join('\n')}`;
  const began = performance.now();
  expect(csv(text).rows).toHaveLength(10_000);
  expect(performance.now() - began).toBeLessThan(2000);
});
