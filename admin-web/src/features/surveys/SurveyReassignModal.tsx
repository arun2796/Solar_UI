import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, errorMessage, problemOf, statusOf } from '../../lib/api'
import type { SurveyDetail } from '../../lib/types'
import { invalidateSurveyData } from '../../lib/invalidate'
import { Button, Field, Modal, Notice, Select, Textarea } from '../../components/ui'
import { canAssign, PERM } from '../../lib/roles'

interface SurveyReassignModalProps {
  open: boolean
  onClose: () => void
  survey: SurveyDetail
  onReassigned?: () => void
}

export function SurveyReassignModal({ open, onClose, survey, onReassigned }: SurveyReassignModalProps) {
  const qc = useQueryClient()
  const [engineerId, setEngineerId] = useState(survey.assignedEngineerId || survey.engineerId || '')
  const [reason, setReason] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const engineersQuery = useQuery({
    queryKey: ['engineers', 'active'],
    queryFn: () => api.engineers.list(true),
    enabled: open,
  })
  // only people allowed to do site surveys (the current assignee stays listed)
  const activeEngineers = engineersQuery.data?.filter(e => e.isActive && canAssign(e, PERM.surveysWork, survey.assignedEngineerId || survey.engineerId)) ?? []

  const canReassign = survey.status === 'assigned' || survey.status === 'draft'

  // The version the office is looking at goes with the request: if the survey changed meanwhile (the engineer synced,
  // someone else reassigned it) the API refuses with 409 instead of handing over a copy nobody has seen.
  const reassignMutation = useMutation({
    mutationFn: (version: number) => api.surveys.reassign(survey.id, { engineerId, reason: reason.trim() || null, version }),
    onSuccess: updated => {
      qc.setQueryData(['survey', survey.id], updated)
      invalidateSurveyData(qc, survey.id)
      onClose()
      onReassigned?.()
    },
    onError: (err) => {
      if (statusOf(err) !== 409) { setErrorMsg(errorMessage(err)); return }
      const p = problemOf(err)
      const current = p.current as SurveyDetail | undefined
      if (current?.id === survey.id) qc.setQueryData(['survey', survey.id], current)
      invalidateSurveyData(qc, survey.id)              // refresh the page behind the dialog
      setErrorMsg(/modified elsewhere/i.test(p.detail ?? '')
        ? 'This survey was changed elsewhere since you opened it (for example the engineer synced or someone else reassigned it). The details have been refreshed; check them and confirm again.'
        : `${p.detail ?? 'The survey cannot be reassigned now.'} The details have been refreshed.`)
    },
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)
    if (!canReassign) {
      setErrorMsg('Only assigned or draft surveys can be reassigned.')
      return
    }
    if (!engineerId) {
      setErrorMsg('Please select a target engineer.')
      return
    }
    reassignMutation.mutate(survey.version)
  }

  return (
    <Modal open={open} title="Reassign Survey Task" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && <Notice tone="error">{errorMsg}</Notice>}

        {!canReassign && <Notice tone="info">This survey is {survey.status.replace('_', ' ')}. Only assigned or draft surveys can be reassigned.</Notice>}

        <p className="text-sm text-slate-600">
          Reassign survey <span className="font-semibold text-slate-900">{survey.surveyRef || survey.id}</span> ({survey.customerName}) to another sales or field engineer.
          Answers, photos and the recommendation stay with the survey; the previous engineer's signature is cleared.
        </p>

        <Field label="New Assigned Engineer *">
          <Select
            value={engineerId}
            onChange={e => setEngineerId(e.target.value)}
            disabled={engineersQuery.isLoading || reassignMutation.isPending}
          >
            <option value="">-- Select Active Engineer --</option>
            {activeEngineers.map(eng => (
              <option key={eng.id} value={eng.id}>
                {eng.name} ({eng.email})
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Reason for Reassignment (Optional - recorded in audit log)">
          <Textarea
            rows={2}
            placeholder="e.g. Schedule balancing, illness, site proximity"
            value={reason}
            onChange={e => setReason(e.target.value)}
          />
        </Field>

        <div className="mt-6 flex justify-end gap-2 border-t border-slate-200 pt-3">
          <Button variant="secondary" onClick={onClose} disabled={reassignMutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={reassignMutation.isPending} disabled={!canReassign}>
            Confirm Reassign
          </Button>
        </div>
      </form>
    </Modal>
  )
}
