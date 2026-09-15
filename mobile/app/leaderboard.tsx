import { LEADERBOARD_PERIODS, type LeaderboardPeriod } from '@knowhub/contracts';
import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';

import { profileErrorCode, useLeaderboard } from '../src/api/profile';
import { useAuthSession } from '../src/auth/session';
import { ErrorState } from '../src/components/ErrorState';

/**
 * `GET /leaderboard` — public, cursor-paginated (docs/05-API.md § Scoring and
 * gamification). `scope` is fixed at `global`, period-only chips: same MVP posture
 * `web/`'s `leaderboard-query.ts` documents — there is no scope picker anywhere in this
 * app, and `scope=category`/`teacher` are deep-link-only on the web app too (no data
 * source for a picker this phase). The signed-in caller's own row (if present on the
 * page) is visually highlighted, comparing `LeaderboardEntry.userId` against
 * `useAuthSession().user.id` — a signed-out viewer sees the same board with no
 * highlight.
 */
export default function LeaderboardScreen() {
  const { t } = useTranslation();
  const { user } = useAuthSession();
  const [period, setPeriod] = useState<LeaderboardPeriod>('all_time');
  const query = useLeaderboard('global', period);

  const rows = useMemo(() => query.data?.pages.flatMap((page) => page.data) ?? [], [query.data]);
  const errorCode = query.isError ? profileErrorCode(query.error) : null;

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t('nav.leaderboard') }} />
      <View className="bg-page flex-1">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingVertical: 12 }}
        >
          {LEADERBOARD_PERIODS.map((p) => (
            <Pressable
              key={p}
              onPress={() => setPeriod(p)}
              className={
                p === period
                  ? 'rounded-control bg-accent px-3.5 py-2'
                  : 'border-border rounded-control border bg-surface px-3.5 py-2'
              }
              testID={`leaderboard-period-${p}`}
            >
              <Text
                className={
                  p === period ? 'text-sm font-medium text-white' : 'text-muted text-sm font-medium'
                }
              >
                {t(`leaderboard.period.${p}`)}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        {query.isLoading ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator />
          </View>
        ) : errorCode ? (
          <ErrorState
            errorCode={errorCode}
            onRetry={() => void query.refetch()}
            testID="leaderboard-error"
          />
        ) : rows.length === 0 ? (
          <View
            className="flex-1 items-center justify-center gap-2 px-6"
            testID="leaderboard-empty"
          >
            <Text className="text-ink text-sm font-semibold">{t('leaderboard.empty')}</Text>
            <Text className="text-muted text-center text-[13px]">{t('leaderboard.emptyHint')}</Text>
          </View>
        ) : (
          <FlatList
            testID="leaderboard-list"
            data={rows}
            keyExtractor={(row) => row.userId}
            renderItem={({ item }) => {
              const isMe = item.userId === user?.id;
              return (
                <View
                  className={
                    isMe
                      ? 'flex-row items-center justify-between bg-accent-subtle px-4 py-3'
                      : 'flex-row items-center justify-between px-4 py-3'
                  }
                  testID="leaderboard-row"
                >
                  <View className="flex-row items-center gap-3">
                    <Text className="text-muted w-8 text-sm font-medium">{item.rank}</Text>
                    <Text
                      className={
                        isMe ? 'text-accent text-sm font-semibold' : 'text-ink text-sm font-medium'
                      }
                    >
                      {item.displayName}
                    </Text>
                    {isMe ? (
                      <View
                        className="rounded-control bg-accent px-1.5 py-0.5"
                        testID="leaderboard-you-badge"
                      >
                        <Text className="text-[10px] font-medium text-white">
                          {t('leaderboard.youBadge')}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text className="text-ink font-mono text-sm">{item.points}</Text>
                </View>
              );
            }}
            ItemSeparatorComponent={() => <View className="border-subtle border-b" />}
            onEndReachedThreshold={0.4}
            onEndReached={() => {
              if (query.hasNextPage && !query.isFetchingNextPage) {
                void query.fetchNextPage();
              }
            }}
            ListFooterComponent={
              query.isFetchingNextPage ? <ActivityIndicator className="my-4" /> : null
            }
            refreshControl={
              <RefreshControl
                refreshing={query.isRefetching}
                onRefresh={() => void query.refetch()}
              />
            }
          />
        )}
      </View>
    </>
  );
}
