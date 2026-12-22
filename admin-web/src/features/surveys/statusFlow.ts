// Office status changes (same rule as the API's SurveyStatusFlow.cs): submitted → reviewed → proposal sent → won / lost,
// one step at a time; one step back to correct a mistake; won ↔ lost. Assigned / draft surveys are submitted from the app.
import type { SurveyStatus } from '../../lib/types.ts'

const STEP: Partial<Record<SurveyStatus, number>> = { draft: 0, submitted: 1, reviewed: 2, proposal_sent: 3, won: 4, lost: 4 }

export const STATUS_LABELS: Record<SurveyStatus, string> = {
  assigned: 'Assigned', draft: 'Draft (reopen for the engineer)', submitted: 'Submitted', reviewed: 'Reviewed',
  proposal_sent: 'Proposal Sent', won: 'Won (Deal Closed)', lost: 'Lost',
}

export function canMoveStatus(from: SurveyStatus, to: SurveyStatus): boolean {
  if (from === to) return true
  if (from === 'assigned' || from === 'draft' || to === 'assigned') return false
  const a = STEP[from], b = STEP[to]
  return a != null && b != null && Math.abs(b - a) <= 1
}

/** The statuses the office can choose from `from` (the current one first). */
export function statusChoices(from: SurveyStatus): SurveyStatus[] {
  const order: SurveyStatus[] = ['draft', 'submitted', 'reviewed', 'proposal_sent', 'won', 'lost']
  return [from, ...order.filter(s => s !== from && canMoveStatus(from, s))]
}
