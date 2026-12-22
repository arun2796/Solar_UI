import { useState } from 'react'
import { Text, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useQuery } from '@tanstack/react-query'
import * as Sharing from 'expo-sharing'
import { api, errorMessage } from '../../../../lib/api'
import { surveyPdfFileName } from '../../../../lib/pdfFileName'
import { fmt } from '../../../../lib/surveyMath'
import { Button, Card, Empty, Loading, Row, Screen, StateBadge } from '../../../../components/ui'
import { colors, font, space } from '../../../../theme'

/**
 * A submitted survey as the server has it (read-only): opens on any phone, including one that never had the draft.
 * Only what was recorded is shown: a blank recommendation is "Pending"; no verdict, panel rating or savings are made up.
 */
export default function ServerSurveyView() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>()
  const router = useRouter()
  const [msg, setMsg] = useState<string | null>(null)
  const [sharing, setSharing] = useState(false)
  const q = useQuery({ queryKey: ['surveys', 'server', serverId], queryFn: () => api.surveys.get(serverId), enabled: !!serverId })

  if (q.isLoading) return <Screen><Loading /></Screen>
  if (q.isError || !q.data) {
    return (
      <Screen>
        <Empty text={q.isError ? errorMessage(q.error) : 'Survey not found.'} />
        <Button title="Retry" variant="secondary" onPress={() => q.refetch()} />
        <Button title="Back" variant="secondary" onPress={() => router.back()} />
      </Screen>
    )
  }

  const s = q.data
  const c = s.calculations ?? {}
  const kw: number | null = typeof c.recommendedSystemSizeKw === 'number' ? c.recommendedSystemSizeKw : null
  const panels: number | null = typeof c.numberOfPanels === 'number' ? c.numberOfPanels : null
  const wp: number | null = typeof c.panelWpUsed === 'number' ? c.panelWpUsed : null
  const visit: string | null = s.data?.section0?.dateOfVisit ?? s.plannedVisitDate ?? null

  const sharePdf = async () => {
    setSharing(true)
    setMsg(null)
    try {
      if (!(await Sharing.isAvailableAsync())) { setMsg('Sharing is not supported on this device.'); return }
      const file = await api.surveys.downloadPdf(s.id, surveyPdfFileName(s.surveyRef, s.id))
      await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', dialogTitle: `Share Site Survey Report ${s.surveyRef ?? ''}`, UTI: 'com.adobe.pdf' })
    } catch (e) {
      setMsg(errorMessage(e))
    } finally {
      setSharing(false)
    }
  }

  return (
    <Screen footer={<Button title="📄  Share PDF" loading={sharing} onPress={sharePdf} />}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm }}>
        <Text style={{ fontSize: font.title, fontWeight: '800', color: colors.primaryDark }}>{s.surveyRef ?? 'Survey'}</Text>
        <StateBadge state={s.status} />
      </View>
      <Text style={{ fontSize: font.large, fontWeight: '800', marginTop: space.xs }}>{s.customerName}</Text>
      <Text style={{ color: colors.muted, marginBottom: space.md }}>{s.siteAddress}</Text>
      <Card>
        <Row k="Visit date" v={visit ? new Date(visit).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'} />
        <Row k="Recommended capacity" v={kw != null ? `${fmt(kw)} kW` : 'Pending'} />
        {panels != null && <Row k="Panels" v={wp != null ? `${panels.toLocaleString('en-IN')} × ${fmt(wp)} Wp` : `${panels.toLocaleString('en-IN')} (rating not chosen)`} />}
        {s.verdict ? <Row k="Verdict" v={String(s.verdict).replace('_', ' ')} /> : null}
        <Row k="Engineer" v={s.engineerName || '—'} />
      </Card>
      <Text style={{ color: colors.muted, fontSize: font.small, marginTop: space.md }}>
        The copy on the server. Submitted surveys are locked; the office can still review them.
      </Text>
      {msg && <Text accessibilityRole="alert" style={{ color: colors.danger, fontWeight: '700', marginTop: space.md }}>{msg}</Text>}
    </Screen>
  )
}
