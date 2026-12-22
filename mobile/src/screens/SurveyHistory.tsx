import type { ReactNode } from 'react'
import { FlatList, Pressable, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useInfiniteQuery } from '@tanstack/react-query'
import { api, errorMessage } from '../lib/api'
import { fmt } from '../lib/surveyMath'
import { Button, Empty, Loading, Screen, StateBadge } from '../components/ui'
import { colors, font, space } from '../theme'

export function SurveyHistory({ header }: { header?: ReactNode }) {
  const router = useRouter()
  // Every survey on the server, 100 at a time as the list scrolls (not just the latest 50).
  const q = useInfiniteQuery({
    queryKey: ['surveys', 'history'],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.surveys.list({ page: pageParam, pageSize: 100 }),
    getNextPageParam: (last, all) => (all.reduce((n, p) => n + (p.items?.length ?? 0), 0) < (last.total ?? 0) && (last.items?.length ?? 0) > 0 ? all.length + 1 : undefined),
  })

  if (q.isLoading) return <Screen>{header}<Loading /></Screen>
  if (q.isError) {
    return (
      <Screen>
        {header}
        <Empty text={errorMessage(q.error)} />
        <Button title="Retry" variant="secondary" onPress={() => q.refetch()} />
      </Screen>
    )
  }

  const items = (q.data?.pages ?? []).flatMap(p => p.items ?? []).filter(s => s.status !== 'draft' && s.status !== 'assigned')

  return (
    <Screen scroll={false}>
      <FlatList ListHeaderComponent={header ? <>{header}</> : undefined}
        data={items}
        keyExtractor={s => s.id}
        refreshing={q.isFetching}
        onRefresh={() => q.refetch()}
        onEndReached={() => { if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage() }}
        onEndReachedThreshold={0.5}
        ListFooterComponent={q.isFetchingNextPage ? <Loading /> : undefined}
        ListEmptyComponent={<Empty text="No site surveys found on server." />}
        renderItem={({ item: s }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(`/(app)/surveys/view/${s.id}`)}    // the server's copy: opens on any phone
            style={{ paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.border }}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm }}>
              <Text style={{ fontSize: font.large, fontWeight: '800', flex: 1 }}>
                {s.customerName}
              </Text>
              {s.surveyRef ? (
                <Text style={{ fontWeight: '800', color: colors.primary, fontSize: font.base }}>
                  {s.surveyRef}
                </Text>
              ) : null}
            </View>

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
              <Text style={{ color: colors.muted, fontSize: font.small, flex: 1 }}>
                {s.siteAddress} · {new Date(s.visitDate ?? s.plannedVisitDate ?? s.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
              </Text>
              <StateBadge state={s.status} />
            </View>

            {/* only what was recorded: a blank recommendation is "Pending"; a verdict only when one was chosen */}
            <View style={{ flexDirection: 'row', gap: space.md, marginTop: 6 }}>
              <Text style={{ fontSize: font.small, fontWeight: '700', color: colors.text }}>
                Recommended: <Text style={{ color: colors.primary }}>{typeof s.recommendedSystemSizeKw === 'number' ? `${fmt(s.recommendedSystemSizeKw)} kW` : 'Pending'}</Text>
              </Text>
              {s.verdict ? <Text style={{ fontSize: font.small, fontWeight: '700', color: colors.text }}>Verdict: {String(s.verdict).replace('_', ' ')}</Text> : null}
            </View>
          </Pressable>
        )}
      />
    </Screen>
  )
}
