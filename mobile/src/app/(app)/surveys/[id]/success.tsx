import { useEffect, useState } from 'react'
import { BackHandler, Linking, Text, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import * as Sharing from 'expo-sharing'
import { surveyDrafts } from '../../../../db'
import type { SurveyDraft } from '../../../../lib/surveyTypes'
import { api } from '../../../../lib/api'
import { syncStore } from '../../../../lib/store'
import { surveyPdfFileName } from '../../../../lib/pdfFileName'
import { calculateSections, recommendedKwOf } from '../../../../lib/surveyMapping'
import { fmt } from '../../../../lib/surveyMath'
import { currentMathSettings } from '../../../../lib/surveySettings'
import { Button, Card, Loading, NotFound, Screen } from '../../../../components/ui'
import { colors, font, space } from '../../../../theme'

export default function SurveySuccess() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const [draft, setDraft] = useState<SurveyDraft | null | undefined>(undefined)
  const [sharing, setSharing] = useState(false)
  const [sharingWhatsApp, setSharingWhatsApp] = useState(false)
  const [emailing, setEmailing] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  // Reload after every sync: a survey submitted offline gets its SV number when it reaches the server.
  const tick = syncStore.use(s => s.tick)
  useEffect(() => {
    void surveyDrafts.get(id).then(setDraft)
  }, [id, tick])

  const finish = () => {
    router.dismissAll()
    router.replace('/(app)/site-surveys')
  }

  useEffect(() => {
    const s = BackHandler.addEventListener('hardwareBackPress', () => {
      finish()
      return true
    })
    return () => s.remove()
  }, [])

  if (draft === undefined) {
    return (
      <Screen>
        <Loading />
      </Screen>
    )
  }

  if (draft === null) {
    return <NotFound text="Survey record not found." onBack={finish} />
  }

  const sent = draft.syncState === 'submitted'
  const surveyNum = draft.surveyNumber || 'No number yet'
  const customerName = draft.customerName || draft.sections?.section0?.customerName || 'Customer'
  // Only what was entered: a blank recommendation is "Pending"; no verdict or savings are made up.
  const calc = draft.sections ? calculateSections(draft.sections, draft.overrides, currentMathSettings()) : null
  const kw = recommendedKwOf(draft.sections, draft.overrides)
  const recommendedText = kw != null ? `${fmt(kw)} kW` : 'Pending'
  const showSavings = calc?.annualSavingsRs != null && (calc.savingsSource === 'manual' || draft.sections?.section9?.includeFinancials === true)
  const annualSavings = showSavings ? calc!.annualSavingsRs! : null
  const verdict = draft.sections?.section9?.verdict ?? null
  const waiting = draft.syncState === 'submitting'
  const notFinished = !sent && !waiting
  const customerPhone = draft.sections?.section1?.contactPhone?.replace(/\D/g, '')

  const handleSharePdf = async () => {
    if (!draft.serverId) {
      setMsg('The survey has been submitted locally and will sync shortly when online.')
      return
    }
    setSharing(true)
    setMsg(null)
    try {
      if (!(await Sharing.isAvailableAsync())) {
        setMsg('Sharing is not supported on this device.')
        return
      }
      const file = await api.surveys.downloadPdf(draft.serverId, surveyPdfFileName(draft.surveyNumber, draft.serverId))
      await Sharing.shareAsync(file.uri, {
        mimeType: 'application/pdf',
        dialogTitle: `Share Site Survey Report ${surveyNum}`,
        UTI: 'com.adobe.pdf',
      })
    } catch (e: any) {
      setMsg(e.message || 'Could not download or share survey PDF.')
    } finally {
      setSharing(false)
    }
  }


  const handleSendWhatsApp = async () => {
    setSharingWhatsApp(true)
    let shareUrl = ''
    if (draft.serverId) {
      try {
        const link = await api.surveys.shareLink(draft.serverId)
        shareUrl = link.url
      } catch {
        // Fall back gracefully to direct message without link
      }
    }
    setSharingWhatsApp(false)

    const phone = customerPhone ? (customerPhone.startsWith('91') ? customerPhone : `91${customerPhone}`) : ''
    const linkText = shareUrl ? `\n\n📄 View / Download your official Survey PDF Report:\n${shareUrl}` : ''
    const text = encodeURIComponent(
      [`Hello ${draft.sections?.section1?.contactPerson || customerName},`, '',
        `Thank you for choosing Shree Abhi Electricals & Engineering Pvt. Ltd. Your rooftop solar site survey (${surveyNum}) has been completed.`, '',
        `Recommended capacity: ${recommendedText}`,
        ...(annualSavings != null ? [`Savings (${calc?.savingsSource === 'manual' ? 'as discussed' : 'estimate'}): ₹${Math.round(annualSavings).toLocaleString('en-IN')} a year`] : []),
        ...(verdict ? [`Verdict: ${verdict.replace('_', ' ').toLowerCase()}`] : []),
      ].join('\n') + `${linkText}\n\nOur engineering team will share the complete proposal shortly.`
    )
    const url = phone ? `https://wa.me/${phone}?text=${text}` : `whatsapp://send?text=${text}`
    void Linking.openURL(url).catch(() => {
      setMsg('WhatsApp is not installed on this device.')
    })
  }

  const handleSendEmail = async () => {
    if (!draft.serverId) {
      setMsg('The survey has been submitted locally and will sync shortly when online.')
      return
    }
    const customerEmail = draft.sections?.section1?.contactEmail
    setEmailing(true)
    setMsg(null)
    try {
      await api.surveys.email(draft.serverId, customerEmail || undefined)
      setMsg(`✓ Report PDF emailed successfully to ${customerEmail || 'customer'}.`)
    } catch (e: any) {
      setMsg(e.message || 'Could not send report email.')
    } finally {
      setEmailing(false)
    }
  }

  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          {!sent && (
            <Text style={{ color: colors.muted, fontSize: font.small, textAlign: 'center' }}>
              The PDF, WhatsApp and email options work once the survey has reached the server.
            </Text>
          )}
          <Button
            title="📄  Share PDF (WhatsApp, Email…)"
            loading={sharing}
            disabled={!sent}
            onPress={handleSharePdf}
          />
          <Button
            title="💬  Send WhatsApp Summary & Link"
            variant="secondary"
            loading={sharingWhatsApp}
            disabled={!sent}
            onPress={handleSendWhatsApp}
          />
          <Button
            title="✉️  Email PDF Report to Customer"
            variant="secondary"
            loading={emailing}
            disabled={!sent}
            onPress={handleSendEmail}
          />
          <Button title="Done" variant="secondary" onPress={finish} />
        </View>
      }
    >
      <View style={{ alignItems: 'center', paddingVertical: space.xl }}>
        <Text style={{ fontSize: 64 }}>☀️</Text>
        <Text
          style={{
            fontSize: font.title,
            fontWeight: '800',
            color: colors.good,
            marginTop: space.md,
          }}
        >
          {sent ? 'Site survey submitted' : waiting ? 'Finishing… waiting for the server' : 'Not finished yet'}
        </Text>
        <Text
          style={{
            fontSize: 28,
            fontWeight: '800',
            marginTop: space.sm,
            letterSpacing: 1,
            color: colors.primaryDark,
          }}
        >
          {surveyNum}
        </Text>
        <Text
          style={{
            color: colors.text,
            fontSize: font.base,
            marginTop: space.xs,
            fontWeight: '700',
            textAlign: 'center',
          }}
        >
          {customerName}
        </Text>
        <Text style={{ color: colors.muted, fontSize: font.small, textAlign: 'center', marginTop: 2 }}>
          {draft.siteAddress}
        </Text>

        <Card style={{ marginTop: space.lg, width: '100%' }}>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              paddingVertical: 6,
              borderBottomWidth: 1,
              borderBottomColor: '#E2E8F0',
            }}
          >
            <Text style={{ color: colors.muted, fontSize: font.small }}>Recommended capacity</Text>
            <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.primaryDark }}>
              {recommendedText}
            </Text>
          </View>

          {annualSavings != null && (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' }}>
              <Text style={{ color: colors.muted, fontSize: font.small }}>Annual savings{calc?.savingsSource === 'estimate' ? ' (estimate)' : ''}</Text>
              <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.good }}>₹{Math.round(annualSavings).toLocaleString('en-IN')}</Text>
            </View>
          )}
          {verdict && (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 }}>
              <Text style={{ color: colors.muted, fontSize: font.small }}>Verdict</Text>
              <Text style={{ fontSize: font.base, fontWeight: '800', color: verdict === 'FEASIBLE' ? colors.good : verdict === 'CONDITIONAL' ? colors.warn : colors.danger }}>
                {verdict.replace('_', ' ')}
              </Text>
            </View>
          )}
        </Card>

        {notFinished && draft.lastError && (
          <View style={{ marginTop: space.md, width: '100%', gap: space.sm }}>
            <Text style={{ color: colors.danger, fontWeight: '700', textAlign: 'center' }}>{draft.lastError}</Text>
            {draft.syncState !== 'reassigned' && <Button title="Back to the survey" variant="secondary" onPress={() => router.replace(`/(app)/surveys/${draft.localId}`)} />}
          </View>
        )}

        {msg && (
          <Text
            accessibilityRole="alert"
            style={{
              color: colors.danger,
              marginTop: space.md,
              fontWeight: '700',
              textAlign: 'center',
            }}
          >
            {msg}
          </Text>
        )}

        <Text
          style={{
            color: colors.muted,
            fontSize: font.small,
            marginTop: space.lg,
            textAlign: 'center',
          }}
        >
          {sent
            ? 'The server confirmed this survey as final. It is locked for editing; the office has the report.'
            : waiting
              ? 'Saved on this phone and locked. It is final only when the server confirms it; this happens automatically when there is a connection.'
              : 'The server has not accepted this survey as final. Your work is kept on this phone.'}
        </Text>
      </View>
    </Screen>
  )
}
