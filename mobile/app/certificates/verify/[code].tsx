import { Stack, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { profileErrorCode, useActiveLocale, useVerifyCertificate } from '../../../src/api/profile';
import { firstParam } from '../../../src/content/route-params';

/**
 * `GET /certificates/verify/{code}` — public, unauthenticated (docs/05-API.md §
 * Certificates). The destination a certificate's QR code / share link points at
 * (`docs/03-ARCHITECTURE.md` § 5); mirrors `web/`'s `certificate-verify.component.ts`
 * field-for-field and derives the same three outcomes from `valid`/`revokedAt` alone,
 * never from comparing `expiresAt` against the device clock (hard rule 4).
 *
 * Review MINOR 5: this screen is pre-built plumbing for the OS-level deep-link box
 * (Phase 8 M8 — `knowhub://verify/{code}` / a universal link opening straight into the
 * app) — there is no in-app path to it yet (no `Link`/button anywhere navigates here);
 * `app/certificates/[id].tsx`'s "Share verification link" shares a `WEB_URL` link, which
 * opens `web/`'s verify page, not this screen. M8 wires the deep link itself.
 */
export default function VerifyCertificateScreen() {
  const { t } = useTranslation();
  const locale = useActiveLocale();
  const params = useLocalSearchParams<{ code: string | string[] }>();
  const code = firstParam(params.code);
  const query = useVerifyCertificate(code);

  const outcome =
    query.data === undefined
      ? null
      : !query.data.valid
        ? query.data.revokedAt !== null
          ? 'revoked'
          : 'expired'
        : 'valid';

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t('certificateVerify.heading') }} />
      <ScrollView className="bg-page flex-1" contentContainerStyle={{ padding: 20, gap: 14 }}>
        {query.isLoading ? (
          <View className="items-center py-10" testID="verify-loading">
            <ActivityIndicator />
            <Text className="text-muted mt-2 text-sm">{t('certificateVerify.loading')}</Text>
          </View>
        ) : query.isError ? (
          profileErrorCode(query.error) === 'NOT_FOUND' ? (
            <View className="gap-1.5" testID="verify-not-found">
              <Text className="text-ink text-lg font-semibold">
                {t('certificateVerify.notFound.title')}
              </Text>
              <Text className="text-muted text-sm">{t('certificateVerify.notFound.message')}</Text>
            </View>
          ) : profileErrorCode(query.error) === 'RATE_LIMITED' ? (
            <View className="gap-1.5" testID="verify-rate-limited">
              <Text className="text-ink text-lg font-semibold">
                {t('certificateVerify.rateLimited.title')}
              </Text>
              <Text className="text-muted text-sm">
                {t('certificateVerify.rateLimited.message')}
              </Text>
            </View>
          ) : (
            <View className="gap-1.5" testID="verify-error">
              <Text className="text-ink text-lg font-semibold">
                {t('certificateVerify.genericErrorTitle')}
              </Text>
              <Text className="text-muted text-sm">
                {t(`errors.${profileErrorCode(query.error)}`)}
              </Text>
            </View>
          )
        ) : outcome === 'valid' && query.data ? (
          <View
            className="gap-3 rounded-card border border-emerald-200 bg-emerald-50 p-4"
            testID="verify-valid"
          >
            <Text className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
              {t('certificateVerify.valid.badge')}
            </Text>
            <Field label={t('certificateVerify.valid.holderLabel')} value={query.data.holderName} />
            <Field label={t('certificateVerify.valid.titleLabel')} value={query.data.title} />
            <Field label={t('certificateVerify.valid.issuerLabel')} value={query.data.issuerName} />
            {query.data.scorePercent !== null ? (
              <Field
                label={t('certificateVerify.valid.scoreLabel')}
                value={t('certificateVerify.valid.scoreValue', { score: query.data.scorePercent })}
              />
            ) : null}
            <Field
              label={t('certificateVerify.valid.issuedLabel')}
              value={new Date(query.data.issuedAt).toLocaleDateString(locale, {
                dateStyle: 'medium',
              })}
            />
          </View>
        ) : outcome === 'revoked' && query.data ? (
          <View
            className="gap-2 rounded-card border border-red-200 bg-red-50 p-4"
            testID="verify-revoked"
          >
            <Text className="text-xs font-semibold uppercase tracking-wide text-red-800">
              {t('certificateVerify.revoked.badge')}
            </Text>
            <Text className="text-sm text-red-950">{t('certificateVerify.revoked.message')}</Text>
          </View>
        ) : outcome === 'expired' ? (
          <View
            className="gap-2 rounded-card border border-amber-200 bg-amber-50 p-4"
            testID="verify-expired"
          >
            <Text className="text-xs font-semibold uppercase tracking-wide text-amber-800">
              {t('certificateVerify.expired.badge')}
            </Text>
            <Text className="text-sm text-amber-950">{t('certificateVerify.expired.message')}</Text>
          </View>
        ) : null}
      </ScrollView>
    </>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <View>
      <Text className="text-muted text-xs font-medium">{label}</Text>
      <Text className="text-ink text-sm">{value}</Text>
    </View>
  );
}
