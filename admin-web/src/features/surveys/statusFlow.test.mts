// Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canMoveStatus, statusChoices } from './statusFlow.ts'

test('status moves one step at a time; drafts and assigned surveys are never pushed forward by the office', () => {
  assert.equal(canMoveStatus('draft', 'won'), false)
  assert.equal(canMoveStatus('assigned', 'won'), false)
  assert.equal(canMoveStatus('draft', 'submitted'), false)
  assert.equal(canMoveStatus('submitted', 'won'), false)
  assert.equal(canMoveStatus('submitted', 'proposal_sent'), false)
  assert.equal(canMoveStatus('submitted', 'reviewed'), true)
  assert.equal(canMoveStatus('reviewed', 'proposal_sent'), true)
  assert.equal(canMoveStatus('proposal_sent', 'won'), true)
  assert.equal(canMoveStatus('proposal_sent', 'lost'), true)
  assert.equal(canMoveStatus('won', 'lost'), true)
  assert.equal(canMoveStatus('reviewed', 'submitted'), true, 'one step back')
  assert.equal(canMoveStatus('submitted', 'draft'), true, 'reopen for the engineer')
  assert.equal(canMoveStatus('won', 'reviewed'), false)
  assert.deepEqual(statusChoices('submitted'), ['submitted', 'draft', 'reviewed'])
  assert.deepEqual(statusChoices('draft'), ['draft'])
  assert.deepEqual(statusChoices('proposal_sent'), ['proposal_sent', 'reviewed', 'won', 'lost'])
})
