import { useCallback, useState } from 'react'
import { Alert, Pressable, RefreshControl, Text, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../../lib/api'
import { authStore, currentEngineerName, useCan } from '../../../lib/auth'
import { PERM } from '../../../lib/types'
import { syncStore } from '../../../lib/store'
import { loadOpenSurveys, openServerSurvey, refreshAssignedSurveys, SurveyOpenError, type OpenSurveyItem } from '../../../sync/surveyWork'
import { Button, Card, Empty, Screen, StateBadge, Title } from '../../../components/ui'
import { colors, font, space, touch } from '../../../theme'

export default function SurveyDashboard() {
  const router = useRouter()
  const canCreate = useCan(PERM.surveysCreate)   // "Start a new survey" (Settings > Roles & permissions)
  const owner = authStore.use(s => s.userId)
  const tick = syncStore.use(s => s.tick)
  const engineer = currentEngineerName()

  const [refreshing, setRefreshing] = useState(false)
  const [openItems, setOpenItems] = useState<OpenSurveyItem[]>([])
  const [opening, setOpening] = useState<string | null>(null)

  const serverSurveys = useQuery({
    queryKey: ['surveys', 'my-surveys', owner],
    queryFn: () => api.surveys.list({ pageSize: 20 }),
    staleTime: 30_000,
  })

  // One source for the list and its badge: server tasks/drafts (incl. reassigned ones) + this account's phone drafts.
  const loadLocal = useCallback(() => {
    if (owner) void loadOpenSurveys(owner).then(setOpenItems)
  }, [owner])

  const refreshServer = useCallback(async () => {
    if (!owner) return
    await refreshAssignedSurveys(owner)
    loadLocal()
  }, [owner, loadLocal])

  useFocusEffect(
    useCallback(() => {
      loadLocal()
      void refreshServer()
      void serverSurveys.refetch()
    }, [loadLocal, refreshServer])     // eslint-disable-line react-hooks/exhaustive-deps
  )

  useFocusEffect(
    useCallback(() => {
      loadLocal()
    }, [loadLocal, tick])
  )

  const onRefresh = async () => {
    setRefreshing(true)
    try {
      await Promise.all([refreshServer(), serverSurveys.refetch()])
    } finally {
      setRefreshing(false)
    }
  }

  const openItem = async (item: OpenSurveyItem) => {
    if (item.localId) { router.push(`/(app)/surveys/${item.localId}`); return }
    if (item.status === 'assigned' && item.serverId) { router.push(`/(app)/surveys/task/${item.serverId}`); return }
    if (!item.serverId) return
    setOpening(item.key)
    try {
      const localId = await openServerSurvey(item.serverId)     // loads the saved answers onto this phone first
      router.push(`/(app)/surveys/${localId}`)
    } catch (err: any) {
      Alert.alert(err instanceof SurveyOpenError ? 'Cannot open this survey' : 'Error', err?.message || 'Could not open the survey.')
      loadLocal()
    } finally {
      setOpening(null)
    }
  }

  const drafts = openItems.filter(i => i.status === 'draft')
  const completed = (serverSurveys.data?.items ?? []).filter(s => s.status !== 'draft' && s.status !== 'assigned')

  const stat = (label: string, value: number | string, onPress?: () => void, tone = colors.text) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={!onPress}
      style={{
        flex: 1,
        minWidth: 140,
        minHeight: 88,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 12,
        padding: space.md,
      }}
    >
      <Text style={{ color: colors.muted, fontSize: font.small }}>{label}</Text>
      <Text style={{ fontSize: 32, fontWeight: '800', color: tone }}>{value}</Text>
    </Pressable>
  )

  return (
    <Screen
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          colors={[colors.primary]}
          tintColor={colors.primary}
        />
      }
      footer={canCreate ? (
        <View style={{ gap: space.xs }}>
          <Button
            title="☀️  Start New Site Survey"
            onPress={() => router.push('/(app)/surveys/new')}
          />
        </View>
      ) : undefined}
    >
      <Title sub={`Survey Engineer: ${engineer}`}>
        {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
      </Title>

      {/* 1. MY OPEN SURVEYS: tasks to start and surveys to continue (one entry per survey) */}
      <Card style={{ borderColor: colors.primary, borderWidth: 1.5 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            <Text style={{ fontWeight: '800', fontSize: font.large, color: colors.primaryDark }}>📋 My surveys</Text>
            {openItems.length > 0 ? (
              <View style={{ backgroundColor: colors.primarySoft, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 2 }}>
                <Text style={{ fontSize: 13, fontWeight: '800', color: colors.primaryDark }}>{openItems.length}</Text>
              </View>
            ) : null}
          </View>
          <Text style={{ fontSize: 12, color: colors.muted }}>Pull to refresh</Text>
        </View>

        {openItems.length > 0 ? (
          openItems.map(item => (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              onPress={() => void openItem(item)}
              disabled={opening === item.key}
              style={({ pressed }) => ({
                flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm, minHeight: touch,
                paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#E2E8F0', opacity: pressed || opening === item.key ? 0.6 : 1,
              })}
            >
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                  <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.text, flexShrink: 1 }}>{item.customerName}</Text>
                  {item.surveyRef ? <Text style={{ fontSize: 13, fontWeight: '700', color: colors.primary }}>{item.surveyRef}</Text> : null}
                </View>
                <Text style={{ color: colors.muted, fontSize: font.small }} numberOfLines={1}>{item.siteAddress || 'Site address not entered yet'}</Text>
                {item.plannedVisitDate ? <Text style={{ fontSize: 13, color: colors.primaryDark, fontWeight: '600', marginTop: 2 }}>📅 Visit: {item.plannedVisitDate}</Text> : null}
                {item.lastError ? <Text style={{ fontSize: 12, color: colors.danger, marginTop: 2 }} numberOfLines={2}>{item.lastError}</Text> : null}
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <StateBadge state={item.phoneState ?? item.status} />
                <Text style={{ fontSize: 12, fontWeight: '800', color: colors.primary }}>
                  {opening === item.key ? 'Loading…' : item.phoneState === 'reassigned' ? 'View' : item.status === 'draft' ? 'Continue survey →' : 'Start →'}
                </Text>
              </View>
            </Pressable>
          ))
        ) : (
          <Empty text="No surveys to start or continue. Tasks the office assigns to you, and your drafts, appear here." />
        )}
      </Card>

      {/* KPI Stats */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.lg }}>
        {stat('Open', openItems.length, undefined, colors.primary)}
        {stat('To continue', drafts.length, () => router.push('/(app)/drafts?kind=surveys'), drafts.length ? colors.warn : colors.text)}
        {stat('Submitted', completed.length, () => router.push('/(app)/history?kind=surveys'), colors.good)}
      </View>

      {/* Submitted Surveys */}
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.sm }}>
          <Text style={{ fontWeight: '800', fontSize: font.large }}>Recent Submitted Surveys</Text>
          <Pressable accessibilityRole="button" onPress={() => router.push('/(app)/history?kind=surveys')}>
            <Text style={{ color: colors.primary, fontWeight: '700', fontSize: font.small }}>
              History ({completed.length}) →
            </Text>
          </Pressable>
        </View>

        {completed.length > 0 ? (
          completed.slice(0, 4).map(s => (
            <Pressable
              key={s.id}
              accessibilityRole="button"
              onPress={() => router.push(`/(app)/surveys/${s.clientLocalId || s.id}`)}
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: space.sm,
                minHeight: 52,
                paddingVertical: 10,
                borderTopWidth: 1,
                borderTopColor: '#E2E8F0',
              }}
            >
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={{ fontSize: font.base, fontWeight: '700' }}>{s.customerName}</Text>
                  {s.surveyRef ? (
                    <Text style={{ fontSize: font.small, fontWeight: '700', color: colors.primary }}>
                      {s.surveyRef}
                    </Text>
                  ) : null}
                </View>
                <Text style={{ color: colors.muted, fontSize: font.small }}>
                  {s.siteAddress} · Status: <Text style={{ textTransform: 'capitalize', fontWeight: '600' }}>{s.status}</Text>
                </Text>
              </View>
              <Text style={{ fontSize: font.small, fontWeight: '800', color: colors.good }}>
                {s.recommendedSystemSizeKw != null ? `${s.recommendedSystemSizeKw} kW` : 'Pending kW'}
              </Text>
            </Pressable>
          ))
        ) : (
          <Empty text="No submitted surveys yet on server." />
        )}
      </Card>
    </Screen>
  )
}

