import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Pressable, ScrollView, Share, Text, View } from 'react-native';

import {
  profileErrorCode,
  useActiveLocale,
  useCertificateDownload,
  useMyCertificates,
} from '../../src/api/profile';
import { useAuthSession } from '../../src/auth/session';
import { ErrorState } from '../../src/components/ErrorState';
import { firstParam } from '../../src/content/route-params';
import { buildVerifyUrl, isHttpUrl } from '../../src/profile/certificate-links';

/**
 * One of the caller's own certificates, by id. There is no `GET /certificates/{id}`
 * single-item read (only `GET /me/certificates` — a list — and
 * `GET /certificates/verify/{code}` — public, by code, not id).
 *
 * **The route param carries ONLY `id` — every displayed field is read back out of
 * `useMyCertificates()`'s own cache, never trusted from the URL** (review MAJOR C, fixing
 * the earlier route-param design: a crafted/edited deep link could put ANY title, score
 * or revocation state into those params before this screen ever ran, and this screen
 * would have rendered them as if the API had said so). `useMyCertificates()` is the SAME
 * query `app/(tabs)/profile.tsx` populates — arriving from that screen's certificate row
 * hits an already-warm cache; a bare/crafted deep link (no prior list visit, or an id
 * that isn't the caller's own) triggers a fresh fetch and, either way, `.find(...)` either
 * finds the row or it doesn't. **Known gap, not fixed by this task**: only the pages
 * `useMyCertificates()` has actually loaded are searched — a caller with enough
 * certificates that the target sits past the first page and deep-links straight to it
 * (skipping the profile screen, which would have paged further) sees `NOT_FOUND` even
 * though the certificate is genuinely theirs; there is still no by-id backend read to
 * fall back to.
 */
export default function CertificateDetailScreen() {
  const { t } = useTranslation();
  const locale = useActiveLocale();
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = firstParam(params.id);

  const { user, isPending: isSessionPending } = useAuthSession();
  const certificatesQuery = useMyCertificates({ enabled: user !== null });
  const certificates = useMemo(
    () => certificatesQuery.data?.pages.flatMap((page) => page.data) ?? [],
    [certificatesQuery.data],
  );
  const certificate = useMemo(() => certificates.find((c) => c.id === id), [certificates, id]);

  const download = useCertificateDownload(id ?? '');

  /**
   * `GET /certificates/{id}/download` is a real `302` redirect to a signed MinIO URL,
   * not the `202` this task's brief guessed (see `useCertificateDownload`'s own doc
   * comment for the doc/code citations). `useCertificateDownload` already follows that
   * redirect and hands back the final URL; `isHttpUrl` is a defense-in-depth check
   * before `Linking.openURL` ever sees it (never open a `javascript:`/`file:` scheme, and
   * — review MINOR 4 — never a plain `http://` URL outside a loopback dev host).
   */
  async function handleOpenPdf(): Promise<void> {
    const result = await download.mutateAsync().catch(() => null);
    if (result && isHttpUrl(result.url)) {
      await Linking.openURL(result.url);
    }
  }

  function handleShare(): void {
    if (!certificate) {
      return;
    }
    Share.share({ message: buildVerifyUrl(certificate.code) }).catch(() => {
      // Nothing recoverable to show — the OS share sheet itself communicates a failure
      // to the user (e.g. a user-cancelled share still resolves, not rejects).
    });
  }

  // `isSessionPending` (review round 3, item 1): while the better-auth session is still
  // restoring, `user` reads `null` and `useMyCertificates({ enabled: false })` never
  // fires — without this term the screen briefly renders the full-page `NOT_FOUND`
  // before the session resolves, same trap `app/(tabs)/profile.tsx`'s own
  // `isPending` check (lines 60-62) already guards against.
  const showLoading = isSessionPending || (user !== null && certificatesQuery.isLoading);
  const showQueryError = !showLoading && certificatesQuery.isError;

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: certificate?.title ?? '' }} />
      {showLoading ? (
        <View
          className="bg-page flex-1 items-center justify-center"
          testID="certificate-detail-loading"
        >
          <ActivityIndicator />
        </View>
      ) : showQueryError ? (
        <ErrorState
          errorCode={profileErrorCode(certificatesQuery.error)}
          onRetry={() => void certificatesQuery.refetch()}
          testID="certificate-detail-error"
        />
      ) : !certificate ? (
        // Signed-out, a crafted id, or a genuinely non-owned id all collapse to the
        // same `NOT_FOUND` — the same existence-opaque posture the backend's own
        // `GET /certificates/{id}/download` already takes for a wrong holder.
        <ErrorState
          errorCode="NOT_FOUND"
          onRetry={() => void certificatesQuery.refetch()}
          testID="certificate-detail-error"
        />
      ) : (
        <ScrollView className="bg-page flex-1" contentContainerStyle={{ padding: 20, gap: 14 }}>
          <Text className="text-ink text-xl font-semibold" testID="certificate-detail-title">
            {certificate.title}
          </Text>
          <Text className="text-faint font-mono text-sm" testID="certificate-detail-code">
            {certificate.code}
          </Text>
          <Text className="text-muted text-sm">
            {t('profile.certificates.issuedLabel')}{' '}
            {new Date(certificate.issuedAt).toLocaleDateString(locale, { dateStyle: 'medium' })}
          </Text>
          {certificate.scorePercent !== null ? (
            <Text className="text-muted text-sm" testID="certificate-detail-score">
              {t('certificateVerify.valid.scoreLabel')}:{' '}
              {t('certificateVerify.valid.scoreValue', { score: certificate.scorePercent })}
            </Text>
          ) : null}
          {certificate.revokedAt !== null ? (
            <View className="gap-1" testID="certificate-detail-revoked">
              <Text className="text-sm font-medium text-red-700">
                {t('profile.certificates.revokedBadge')}
              </Text>
              {certificate.revocationReason ? (
                <Text className="text-muted text-sm">{certificate.revocationReason}</Text>
              ) : null}
            </View>
          ) : null}

          <Pressable
            className="rounded-control bg-accent px-4 py-2.5 disabled:opacity-60"
            disabled={download.isPending}
            onPress={() => void handleOpenPdf()}
            testID="certificate-open-pdf"
          >
            <Text className="text-center text-sm font-medium text-white">
              {download.isPending
                ? t('profile.certificates.downloading')
                : t('profile.certificates.openPdf')}
            </Text>
          </Pressable>
          {download.isError ? (
            <Text className="text-sm text-amber-800" testID="certificate-download-error">
              {t(`errors.${profileErrorCode(download.error)}`)}
            </Text>
          ) : null}

          {/* Review MINOR 7: a revoked certificate's verify link only ever confirms
              `valid: false` — sharing it has no legitimate use once revoked. */}
          {certificate.revokedAt === null ? (
            <Pressable
              className="rounded-control border-border border px-4 py-2.5"
              onPress={handleShare}
              testID="certificate-share-link"
            >
              <Text className="text-ink text-center text-sm font-medium">
                {t('profile.certificates.shareLink')}
              </Text>
            </Pressable>
          ) : null}
        </ScrollView>
      )}
    </>
  );
}
