import { Stack, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, ScrollView, Share, Text, View } from 'react-native';

import { profileErrorCode, useCertificateDownload } from '../../src/api/profile';
import { ErrorState } from '../../src/components/ErrorState';
import { firstParam } from '../../src/content/route-params';
import { buildVerifyUrl, isHttpUrl } from '../../src/profile/certificate-links';

/**
 * One of the caller's own certificates. There is no `GET /certificates/{id}` single-item
 * read (only `GET /me/certificates` — a list — and `GET /certificates/verify/{code}` —
 * public, by code, not id); this screen therefore reads its display fields from route
 * params, passed by `app/(tabs)/profile.tsx`'s certificate row when it navigates here.
 * A direct deep link with no/incomplete params (no prior list visit) has nothing to
 * render and falls back to `ErrorState` — a known gap given no by-id backend read, not a
 * bug this task's scope covers fixing.
 */
export default function CertificateDetailScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{
    id: string | string[];
    title?: string | string[];
    code?: string | string[];
    issuedAt?: string | string[];
    scorePercent?: string | string[];
    revokedAt?: string | string[];
    revocationReason?: string | string[];
  }>();
  const id = firstParam(params.id);
  const title = firstParam(params.title);
  const code = firstParam(params.code);
  const issuedAt = firstParam(params.issuedAt);
  const scorePercentRaw = firstParam(params.scorePercent);
  const revokedAtRaw = firstParam(params.revokedAt);
  const revocationReason = firstParam(params.revocationReason);

  const hasRequiredParams = Boolean(id && title && code && issuedAt);
  const download = useCertificateDownload(id ?? '');

  /**
   * `GET /certificates/{id}/download` is a real `302` redirect to a signed MinIO URL,
   * not the `202` this task's brief guessed (see `useCertificateDownload`'s own doc
   * comment for the doc/code citations). `useCertificateDownload` already follows that
   * redirect and hands back the final URL; `isHttpUrl` is a defense-in-depth check
   * before `Linking.openURL` ever sees it (never open a `javascript:`/`file:` scheme).
   */
  async function handleOpenPdf(): Promise<void> {
    const result = await download.mutateAsync().catch(() => null);
    if (result && isHttpUrl(result.url)) {
      await Linking.openURL(result.url);
    }
  }

  function handleShare(): void {
    if (!code) {
      return;
    }
    Share.share({ message: buildVerifyUrl(code) }).catch(() => {
      // Nothing recoverable to show — the OS share sheet itself communicates a failure
      // to the user (e.g. a user-cancelled share still resolves, not rejects).
    });
  }

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: title ?? '' }} />
      {!hasRequiredParams ? (
        <ErrorState errorCode="NOT_FOUND" onRetry={() => {}} testID="certificate-detail-error" />
      ) : (
        <ScrollView className="bg-page flex-1" contentContainerStyle={{ padding: 20, gap: 14 }}>
          <Text className="text-ink text-xl font-semibold" testID="certificate-detail-title">
            {title}
          </Text>
          <Text className="text-faint font-mono text-sm" testID="certificate-detail-code">
            {code}
          </Text>
          <Text className="text-muted text-sm">
            {t('profile.certificates.issuedLabel')}{' '}
            {new Date(issuedAt as string).toLocaleDateString(undefined, { dateStyle: 'medium' })}
          </Text>
          {scorePercentRaw ? (
            <Text className="text-muted text-sm" testID="certificate-detail-score">
              {t('certificateVerify.valid.scoreLabel')}:{' '}
              {t('certificateVerify.valid.scoreValue', { score: Number(scorePercentRaw) })}
            </Text>
          ) : null}
          {revokedAtRaw ? (
            <View className="gap-1" testID="certificate-detail-revoked">
              <Text className="text-sm font-medium text-red-700">
                {t('profile.certificates.revokedBadge')}
              </Text>
              {revocationReason ? (
                <Text className="text-muted text-sm">{revocationReason}</Text>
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

          <Pressable
            className="rounded-control border-border border px-4 py-2.5"
            onPress={handleShare}
            testID="certificate-share-link"
          >
            <Text className="text-ink text-center text-sm font-medium">
              {t('profile.certificates.shareLink')}
            </Text>
          </Pressable>
        </ScrollView>
      )}
    </>
  );
}
