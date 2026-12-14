import { describe, expect, it } from 'vitest';
import { readWorkbook, XLSX_TARBALL } from '../../../../../src/partner/console/spend-import/workbook.mts';

describe('readWorkbook', () => {
  it('names the SheetJS tarball to install when xlsx does not load', async () => {
    const load = () => Promise.reject(new Error('Cannot find package xlsx'));
    await expect(readWorkbook(new ArrayBuffer(8), load)).rejects.toMatchObject({
      reason: 'missing_package',
      message: `The console cannot read this file type. Install xlsx from ${XLSX_TARBALL} in the console app to read Excel files.`,
    });
  });
});
