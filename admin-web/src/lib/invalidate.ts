import type { QueryClient } from '@tanstack/react-query'

/** Everything derived from client data: lists, detail, schedule/calendar, AMC, dashboard cards. */
export function invalidateClientData(qc: QueryClient, clientId?: string) {
  for (const key of ['clients', 'schedule', 'amc', 'dashboard']) void qc.invalidateQueries({ queryKey: [key] })
  if (clientId) void qc.invalidateQueries({ queryKey: ['client', clientId] })
}

/** Appointment changes show on the calendar, client pages and the upcoming list. */
export function invalidateAppointments(qc: QueryClient) {
  for (const key of ['appointments', 'schedule']) void qc.invalidateQueries({ queryKey: [key] })
}

/** A report change (e.g. admin correction) also moves the client's next due date and defect counts. */
export function invalidateReportData(qc: QueryClient, reportId: string, clientId?: string) {
  void qc.invalidateQueries({ queryKey: ['report', reportId] })
  for (const key of ['reports', 'defects', 'pdf']) void qc.invalidateQueries({ queryKey: [key] })
  invalidateClientData(qc, clientId)
}

/** A survey edit or reassignment changes its detail, the survey list (capacity, verdict, engineer) and the audit trail. */
export function invalidateSurveyData(qc: QueryClient, surveyId?: string) {
  if (surveyId) void qc.invalidateQueries({ queryKey: ['survey', surveyId] })
  for (const key of ['surveys', 'audit']) void qc.invalidateQueries({ queryKey: [key] })
}
