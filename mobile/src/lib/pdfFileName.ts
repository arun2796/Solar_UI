// PDF file names. KEEP IDENTICAL: mobile/src/lib/pdfFileName.ts and admin-web/src/lib/pdfFileName.ts (a test fails when
// they differ). Mirrors the API's PdfFileNames.cs, so the server's Content-Disposition, the website download, the phone's
// history, success screen and share sheet all suggest the same name. Tests: pdfFileName.test.mts and PdfFileNameTests.cs.

const MAX_NAME_LENGTH = 80
const INVALID_CHARS = new Set([String.fromCharCode(92), '/', ':', '*', '?', '"', '<', '>', '|'])   // 92 = backslash

/** Control, invisible-format and line/paragraph separator characters (no regex Unicode properties: older JS engines). */
function isInvalid(ch: string): boolean {
  if (INVALID_CHARS.has(ch)) return true
  const c = ch.codePointAt(0) ?? 0
  return c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0xad || (c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202e)
    || (c >= 0x2060 && c <= 0x206f) || c === 0xfeff
}

/**
 * Letters of any script, digits, spaces and ordinary punctuation are kept; characters Windows, Android or iOS refuse in
 * file names and control characters become spaces; spaces collapse; dots and spaces at the ends are trimmed.
 */
export function sanitizeFileName(value: string | null | undefined): string {
  if (!value || !value.trim()) return ''
  let out = ''
  let lastSpace = false
  for (const ch of value.normalize('NFC')) {
    if (isInvalid(ch) || ch.trim() === '') {
      if (!lastSpace && out.length > 0) out += ' '
      lastSpace = true
      continue
    }
    out += ch
    lastSpace = false
  }
  out = trimEnds(out)
  const parts = graphemes(out)
  if (parts.length > MAX_NAME_LENGTH) out = trimEnds(parts.slice(0, MAX_NAME_LENGTH).join(''))
  return out
}

function trimEnds(s: string): string {
  return s.replace(/^[ .]+|[ .]+$/g, '')
}

function graphemes(s: string): string[] {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(t: string): Iterable<{ segment: string }> } }).Segmenter
  if (Seg) return Array.from(new Seg(undefined, { granularity: 'grapheme' }).segment(s), x => x.segment)
  return Array.from(s)
}

/**
 * Maintenance report: "{client}_PMC-{yyyy}-{ddMM}.pdf" from the VISIT date (not the submission date), e.g.
 * "VGN Stafford_PMC-2026-2212.pdf". The official report number (PMC-2026-0002) stays inside the PDF.
 * visitDate is the API's yyyy-MM-dd.
 */
export function maintenancePdfFileName(clientName: string | null | undefined, visitDate: string): string {
  const name = sanitizeFileName(clientName) || 'Maintenance report'
  const [y, m, d] = (visitDate || '').slice(0, 10).split('-')
  return `${name}_PMC-${y}-${d}${m}.pdf`
}

/** Survey PDF: the survey number (SV-0012.pdf), unchanged. */
export function surveyPdfFileName(surveyRef: string | null | undefined, id: string): string {
  return `${sanitizeFileName(surveyRef) || `draft-${id.slice(0, 8)}`}.pdf`
}

/** The file name a Content-Disposition header suggests (filename* first, then filename), or null. */
export function fileNameFromContentDisposition(header: string | null | undefined): string | null {
  if (!header) return null
  const star = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(header)
  if (star) {
    try { return decodeURIComponent(star[2].trim().replace(/^"|"$/g, '')) } catch { /* fall through */ }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(header)
  return plain ? (plain[2] ?? plain[1]).trim() : null
}

/**
 * A name that is not in `taken` yet: "Name.pdf", then "Name (2).pdf", "Name (3).pdf"… Used before saving a download
 * so an earlier file with the same name is never overwritten.
 */
export function uniqueFileName(name: string, taken: Iterable<string>): string {
  const set = new Set(Array.from(taken, t => t.toLowerCase()))
  if (!set.has(name.toLowerCase())) return name
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  for (let i = 2; ; i++) {
    const candidate = `${base} (${i})${ext}`
    if (!set.has(candidate.toLowerCase())) return candidate
  }
}
