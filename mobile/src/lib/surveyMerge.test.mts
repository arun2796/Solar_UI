// "Survey was modified elsewhere" (HTTP 409): what an editor typed is kept, other people's edits are merged in, and real
// clashes are listed for an explicit choice. Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeSurvey, resolveConflicts, sameValue } from './surveyMerge.ts'

const base = {
  data: { section1: { contactPerson: 'A', phone: null }, section4: null, section9: { panelWp: null, verdict: null } },
  overrides: { overrideSystemSizeKw: 800, overrideNumberOfPanels: null, overrideMonthlySavingsRs: null },
}

test('non-overlapping edits merge without asking', () => {
  const mine = structuredClone(base); mine.data.section1.phone = '9876543210' as never              // the phone adds a phone number
  const theirs = structuredClone(base); theirs.overrides.overrideMonthlySavingsRs = 720_000 as never   // the office adds savings
  ;(theirs.data.section9 as Record<string, unknown>).panelWp = 720
  const r = mergeSurvey(base, mine, theirs)
  assert.equal(r.conflicts.length, 0)
  assert.equal(r.merged.data.section1.phone, '9876543210')
  assert.equal(r.merged.overrides.overrideMonthlySavingsRs, 720_000)
  assert.equal((r.merged.data.section9 as Record<string, unknown>).panelWp, 720)
  assert.equal(r.merged.data.section4, null, 'an untouched section stays empty')
  assert.ok(r.takenFromTheirs.includes('overrides.overrideMonthlySavingsRs'))
})

test('the same field changed differently is a conflict with both values', () => {
  const mine = structuredClone(base); (mine.data.section9 as Record<string, unknown>).panelWp = 620
  const theirs = structuredClone(base); (theirs.data.section9 as Record<string, unknown>).panelWp = 720
  const r = mergeSurvey(base, mine, theirs)
  assert.equal(r.conflicts.length, 1)
  assert.deepEqual(r.conflicts[0], { path: 'data.section9.panelWp', label: 'Panel rating (Wp)', base: null, mine: 620, theirs: 720 })
  assert.equal((resolveConflicts(r.merged, r.conflicts, { 'data.section9.panelWp': 'mine' }).data.section9 as Record<string, unknown>).panelWp, 620)
  assert.equal((resolveConflicts(r.merged, r.conflicts, {}).data.section9 as Record<string, unknown>).panelWp, 720)
})

test('counts, savings and overrides conflict too', () => {
  const mine = structuredClone(base); mine.overrides.overrideNumberOfPanels = 1111 as never
  const theirs = structuredClone(base); theirs.overrides.overrideNumberOfPanels = 1112 as never
  const r = mergeSurvey(base, mine, theirs)
  assert.deepEqual(r.conflicts.map(c => c.label), ['Number of panels'])
})

test('a phone null never blanks an office value (with or without a known base)', () => {
  const office = structuredClone(base); office.overrides.overrideMonthlySavingsRs = 720_000 as never
  const phoneNoBase = { ...structuredClone(base), overrides: { overrideSystemSizeKw: 800, overrideNumberOfPanels: null, overrideMonthlySavingsRs: null } }
  assert.equal(mergeSurvey(null, phoneNoBase, office).merged.overrides.overrideMonthlySavingsRs, 720_000)

  const baseWithSavings = structuredClone(base); baseWithSavings.overrides.overrideMonthlySavingsRs = 600_000 as never
  const phoneCleared = structuredClone(base)                                                             // phone cleared it
  const r = mergeSurvey(baseWithSavings, phoneCleared, office, { protectTheirsFromNulls: true })
  assert.equal(r.conflicts.length, 0)
  assert.equal(r.merged.overrides.overrideMonthlySavingsRs, 720_000)
  assert.equal(mergeSurvey(baseWithSavings, phoneCleared, office).conflicts.length, 1, 'the office editor is asked instead')
})

test('changing one contact field leaves other sections and overrides unchanged', () => {
  const mine = structuredClone(base); mine.data.section1.contactPerson = 'B'
  const r = mergeSurvey(base, mine, structuredClone(base))
  assert.deepEqual(r.merged.overrides, base.overrides)
  assert.deepEqual(r.merged.data.section9, base.data.section9)
  assert.equal(r.merged.data.section1.contactPerson, 'B')
})

test('equality treats null, undefined and empty text alike and numbers by value', () => {
  assert.ok(sameValue(null, undefined))
  assert.ok(sameValue('', null))
  assert.ok(sameValue(5, 5.0))
  assert.ok(!sameValue(0, null), 'zero is a value')
  assert.ok(sameValue([1, 2], [1, 2]))
})
