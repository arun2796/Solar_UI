// Same cases as the API's PdfFileNameTests.cs. Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileNameFromContentDisposition, maintenancePdfFileName, sanitizeFileName, surveyPdfFileName, uniqueFileName } from './pdfFileName.ts'

const cases: [string | null, string, string][] = [
  ['VGN Stafford', '2026-12-22', 'VGN Stafford_PMC-2026-2212.pdf'],
  ['  A/B: Traders*?  ', '2026-01-05', 'A B Traders_PMC-2026-0501.pdf'],
  ['Café Résidence', '2026-12-22', 'Café Résidence_PMC-2026-2212.pdf'],
  ['ஸ்ரீ Traders', '2026-03-09', 'ஸ்ரீ Traders_PMC-2026-0903.pdf'],
  ['<>|"', '2026-12-22', 'Maintenance report_PMC-2026-2212.pdf'],
  [null, '2026-12-22', 'Maintenance report_PMC-2026-2212.pdf'],
  ['Name.', '2026-12-22', 'Name_PMC-2026-2212.pdf'],
  ['Line\nbreak\tand  spaces', '2026-12-22', 'Line break and spaces_PMC-2026-2212.pdf'],
]
for (const [client, visit, expected] of cases) {
  test(`maintenance file name: ${JSON.stringify(client)} ${visit}`, () => assert.equal(maintenancePdfFileName(client, visit), expected))
}

test('visit date with a time part and long names', () => {
  assert.equal(maintenancePdfFileName('VGN Stafford', '2026-12-22T00:00:00'), 'VGN Stafford_PMC-2026-2212.pdf')
  assert.equal(maintenancePdfFileName('a'.repeat(200), '2026-12-22'), 'a'.repeat(80) + '_PMC-2026-2212.pdf')
  assert.equal(sanitizeFileName('   '), '')
})

test('survey file name is unchanged (the survey number)', () => {
  assert.equal(surveyPdfFileName('SV-0012', 'abcdef12-0000'), 'SV-0012.pdf')
  assert.equal(surveyPdfFileName(null, 'abcdef12-0000'), 'draft-abcdef12.pdf')
})

test('reads the API Content-Disposition (filename* first)', () => {
  assert.equal(fileNameFromContentDisposition(`attachment; filename="Cafe Residence_PMC-2026-2212.pdf"; filename*=UTF-8''Caf%C3%A9%20R%C3%A9sidence_PMC-2026-2212.pdf`), 'Café Résidence_PMC-2026-2212.pdf')
  assert.equal(fileNameFromContentDisposition('inline; filename="VGN Stafford_PMC-2026-2212.pdf"'), 'VGN Stafford_PMC-2026-2212.pdf')
  assert.equal(fileNameFromContentDisposition(null), null)
})

test('duplicate downloads get a new name instead of replacing the earlier file', () => {
  const n = 'VGN Stafford_PMC-2026-2212.pdf'
  assert.equal(uniqueFileName(n, []), n)
  assert.equal(uniqueFileName(n, [n]), 'VGN Stafford_PMC-2026-2212 (2).pdf')
  assert.equal(uniqueFileName(n, [n, 'vgn stafford_PMC-2026-2212 (2).pdf']), 'VGN Stafford_PMC-2026-2212 (3).pdf')
})
