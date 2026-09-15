import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { Link } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { resolveAuthErrorKey } from '../../src/auth/auth-error-code';
import { useAuthSession, signOut } from '../../src/auth/session';
import {
  profileErrorCode,
  useActiveLocale,
  useMyBadges,
  useMyCertificates,
  useMyProfile,
} from '../../src/api/profile';
import { ErrorState } from '../../src/components/ErrorState';

/** Home tab, signed-in state — points/rank, earned badges and certificates
 * (docs/05-API.md § Scoring and gamification, § Certificates; Phase 8 M6). Section-level
 * loading/error/empty states, same "one bad section doesn't blank the screen" posture
 * `web/`'s `ProfileComponent` uses. Signed-out state and the sign-in/out flow below are
 * unchanged from Phase 8 M2. */
export default function ProfileScreen() {
  const { t } = useTranslation();
  const locale = useActiveLocale();
  const { user, isPending } = useAuthSession();
  const [signingOut, setSigningOut] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const signedIn = user !== null;
  const profile = useMyProfile({ enabled: signedIn });
  const badgesQuery = useMyBadges({ enabled: signedIn });
  const certificatesQuery = useMyCertificates({ enabled: signedIn });

  const badges = useMemo(
    () => badgesQuery.data?.pages.flatMap((page) => page.data) ?? [],
    [badgesQuery.data],
  );
  const certificates = useMemo(
    () => certificatesQuery.data?.pages.flatMap((page) => page.data) ?? [],
    [certificatesQuery.data],
  );

  async function handleSignOut(): Promise<void> {
    if (signingOut) {
      return;
    }
    setSigningOut(true);
    setErrorKey(null);
    try {
      await signOut();
    } catch (error) {
      // The credential is already dropped either way (`session.ts`'s `signOut` clears
      // it in a `finally`) — this only surfaces the server-side failure to the user.
      setErrorKey(resolveAuthErrorKey(error));
    } finally {
      setSigningOut(false);
    }
  }

  if (isPending) {
    return <View className="bg-page flex-1" />;
  }

  if (!user) {
    return (
      <View className="bg-page flex-1 items-center justify-center gap-4 px-6">
        <Text className="text-ink text-xl font-semibold">{t('nav.profile')}</Text>
        <Link
          href="/sign-in"
          className="rounded-control bg-accent px-4 py-2 text-sm font-medium text-white"
          testID="profile-sign-in-link"
        >
          {t('auth.status.signIn')}
        </Link>
        <Link
          href="/sign-up"
          className="text-accent text-sm font-medium"
          testID="profile-sign-up-link"
        >
          {t('auth.status.signUp')}
        </Link>
      </View>
    );
  }

  return (
    <ScrollView className="bg-page flex-1" contentContainerStyle={{ padding: 20, gap: 20 }}>
      <View className="items-center gap-2">
        <Text className="text-ink text-xl font-semibold">{user.name}</Text>
        <Text className="text-muted text-sm">
          {t('auth.status.signedInAs', { email: user.email })}
        </Text>
        {user.emailVerified ? (
          <View
            className="rounded-control bg-accent-subtle px-2.5 py-1"
            testID="profile-verified-badge"
          >
            <Text className="text-accent text-xs font-medium">{t('profile.verifiedBadge')}</Text>
          </View>
        ) : null}
        {/* `GET /me/roles` (`useMyProfile`) — role chips beyond the baseline `student`
            role every account has. Reuses the admin app's `roles.role.*` labels (same
            role vocabulary, `packages/contracts` `USER_ROLES`), no new i18n keys. */}
        {profile.roles.filter((role) => role !== 'student').length > 0 ? (
          <View className="flex-row flex-wrap justify-center gap-1.5" testID="profile-role-chips">
            {profile.roles
              .filter((role) => role !== 'student')
              .map((role) => (
                <View key={role} className="rounded-control bg-accent-subtle px-2.5 py-1">
                  <Text className="text-accent text-xs font-medium">{t(`roles.role.${role}`)}</Text>
                </View>
              ))}
          </View>
        ) : null}
        {!user.emailVerified && (
          <Text className="text-center text-sm text-amber-700" testID="profile-verify-email-notice">
            {t('auth.signUp.success')}
          </Text>
        )}
        {errorKey ? (
          <Text className="text-sm text-red-700" testID="profile-sign-out-error">
            {t(errorKey)}
          </Text>
        ) : null}
        <Pressable
          className="rounded-control border-border mt-2 border px-4 py-2 disabled:opacity-60"
          disabled={signingOut}
          onPress={() => void handleSignOut()}
          testID="profile-sign-out"
        >
          <Text className="text-ink text-sm font-medium">{t('auth.signOut')}</Text>
        </Pressable>
        <Link href="/leaderboard" className="text-accent mt-1 text-sm font-medium">
          {t('nav.leaderboard')}
        </Link>
      </View>

      <View testID="profile-stats">
        {profile.statsLoading ? (
          <ActivityIndicator />
        ) : profile.statsErrorCode ? (
          <ErrorState
            errorCode={profile.statsErrorCode}
            onRetry={profile.refetchStats}
            testID="profile-stats-error"
          />
        ) : (
          <View className="flex-row gap-3">
            <StatCard
              label={t('profile.stats.pointsLabel')}
              value={String(profile.totalPoints ?? 0)}
              testID="profile-points-total"
            />
            <StatCard
              label={t('profile.stats.rankLabel')}
              value={profile.rank?.toString() ?? t('profile.stats.rankPlaceholder')}
              testID="profile-rank"
            />
          </View>
        )}
      </View>

      <View className="gap-3" testID="profile-badges-section">
        <Text className="text-ink text-base font-semibold">{t('profile.badges.heading')}</Text>
        {badgesQuery.isLoading ? (
          <ActivityIndicator />
        ) : badgesQuery.isError ? (
          <Text className="text-sm text-red-700">
            {t(`errors.${profileErrorCode(badgesQuery.error)}`)}
          </Text>
        ) : badges.length === 0 ? (
          <Text className="text-muted text-sm" testID="profile-badges-empty">
            {t('profile.badges.empty')}
          </Text>
        ) : (
          <View className="flex-row flex-wrap gap-3">
            {badges.map((badge) => (
              <View
                key={badge.id}
                className="border-border w-[47%] gap-1 rounded-card border bg-surface p-3"
                testID="profile-badge"
              >
                <Text className="text-ink text-sm font-semibold" numberOfLines={1}>
                  {badge.name}
                </Text>
                <Text className="text-muted text-xs" numberOfLines={2}>
                  {badge.description}
                </Text>
                <Text className="text-faint text-xs">
                  {new Date(badge.awardedAt).toLocaleDateString(locale, {
                    dateStyle: 'medium',
                  })}
                </Text>
              </View>
            ))}
          </View>
        )}
        {badgesQuery.hasNextPage ? (
          <LoadMoreButton
            loading={badgesQuery.isFetchingNextPage}
            onPress={() => void badgesQuery.fetchNextPage()}
          />
        ) : null}
      </View>

      <View className="gap-3" testID="profile-certificates-section">
        <Text className="text-ink text-base font-semibold">
          {t('profile.certificates.heading')}
        </Text>
        {certificatesQuery.isLoading ? (
          <ActivityIndicator />
        ) : certificatesQuery.isError ? (
          <Text className="text-sm text-red-700">
            {t(`errors.${profileErrorCode(certificatesQuery.error)}`)}
          </Text>
        ) : certificates.length === 0 ? (
          <Text className="text-muted text-sm" testID="profile-certificates-empty">
            {t('profile.certificates.empty')}
          </Text>
        ) : (
          <View className="gap-2.5">
            {certificates.map((certificate) => (
              // Route param carries ONLY `id` (review MAJOR C) — the detail screen
              // trusts nothing from the URL beyond that; it reads the rest of the
              // certificate's fields back out of `useMyCertificates()`'s own cache.
              <Link
                key={certificate.id}
                href={{ pathname: '/certificates/[id]', params: { id: certificate.id } }}
                asChild
              >
                <Pressable
                  className="border-border gap-1 rounded-card border bg-surface p-3.5"
                  testID="profile-certificate"
                >
                  <Text className="text-ink text-sm font-semibold" numberOfLines={1}>
                    {certificate.title}
                  </Text>
                  <Text className="text-faint font-mono text-xs">
                    {certificate.code} ·{' '}
                    {new Date(certificate.issuedAt).toLocaleDateString(locale, {
                      dateStyle: 'medium',
                    })}
                  </Text>
                  {certificate.revokedAt !== null ? (
                    <Text className="text-xs font-medium text-red-700">
                      {t('profile.certificates.revokedBadge')}
                    </Text>
                  ) : null}
                </Pressable>
              </Link>
            ))}
          </View>
        )}
        {certificatesQuery.hasNextPage ? (
          <LoadMoreButton
            loading={certificatesQuery.isFetchingNextPage}
            onPress={() => void certificatesQuery.fetchNextPage()}
          />
        ) : null}
      </View>
    </ScrollView>
  );
}

function StatCard({ label, value, testID }: { label: string; value: string; testID: string }) {
  return (
    <View
      className="border-border flex-1 gap-1 rounded-card border bg-surface p-3.5"
      testID={testID}
    >
      <Text className="text-muted text-xs">{label}</Text>
      <Text className="text-accent text-xl font-semibold">{value}</Text>
    </View>
  );
}

function LoadMoreButton({ loading, onPress }: { loading: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <Pressable
      className="border-border self-start rounded-control border bg-surface px-3.5 py-2 disabled:opacity-50"
      disabled={loading}
      onPress={onPress}
    >
      <Text className="text-muted text-sm font-medium">
        {loading ? t('content.loading') : t('search.loadMore')}
      </Text>
    </Pressable>
  );
}
