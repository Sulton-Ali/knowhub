import type { Certificate } from '@knowhub/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';
import { Linking, Share } from 'react-native';

// `src/config.ts` reads `Constants.expoConfig.extra`, unpopulated under `jest-expo`
// (same precedent `TeacherProfileScreen.test.tsx` documents).
jest.mock('../config', () => ({
  API_URL: 'http://localhost:3000',
  WEB_URL: 'http://localhost:4200',
}));

// `<Stack.Screen>` needs a real navigator ancestor — mocked to a no-op, same
// `TeacherProfileScreen.test.tsx` precedent.
jest.mock('expo-router', () => ({
  useLocalSearchParams: jest.fn(),
  Stack: { Screen: () => null },
}));

jest.mock('../api/profile', () => ({
  useCertificateDownload: jest.fn(),
  useMyCertificates: jest.fn(),
  useActiveLocale: jest.fn().mockReturnValue('en'),
  profileErrorCode: jest.requireActual('../api/profile').profileErrorCode,
}));

jest.mock('../auth/session', () => ({ useAuthSession: jest.fn() }));

import { useLocalSearchParams } from 'expo-router';

import i18n from '../i18n';
import CertificateDetailScreen from '../../app/certificates/[id]';
import { useCertificateDownload, useMyCertificates } from '../api/profile';
import { useAuthSession } from '../auth/session';

const mockedUseLocalSearchParams = useLocalSearchParams as jest.Mock;
const mockedUseCertificateDownload = useCertificateDownload as jest.MockedFunction<
  typeof useCertificateDownload
>;
const mockedUseMyCertificates = useMyCertificates as jest.MockedFunction<typeof useMyCertificates>;
const mockedUseAuthSession = useAuthSession as jest.MockedFunction<typeof useAuthSession>;

const SIGNED_IN_USER = { id: 'user-1', email: 'a@b.com', name: 'A', emailVerified: true };

const OWNED_CERTIFICATE: Certificate = {
  id: 'cert-1',
  code: 'K7H2M9QX4T3B',
  testId: 'test-1',
  attemptId: 'attempt-1',
  holderName: 'A',
  title: 'Constitutional Law',
  issuerName: 'Prof. B',
  scorePercent: 85,
  issuedAt: '2026-08-04T10:30:00.000Z',
  expiresAt: null,
  revokedAt: null,
  revocationReason: null,
  verificationCount: 0,
};

function idleMutation(): Partial<ReturnType<typeof useCertificateDownload>> {
  return {
    mutateAsync: jest.fn(),
    isPending: false,
    isError: false,
    error: null,
  };
}

/** `useMyCertificates()`'s own return shape — this screen reads certificates ONLY from
 * here (review MAJOR C), never from route params. */
function certificatesQueryWith(
  certificates: Certificate[],
): Partial<ReturnType<typeof useMyCertificates>> {
  return {
    data: {
      pages: [{ data: certificates, meta: { hasMore: false, nextCursor: undefined } }],
      pageParams: [undefined],
    },
    isLoading: false,
    isError: false,
    error: null,
    refetch: jest.fn(),
  };
}

async function renderScreen() {
  await render(
    <I18nextProvider i18n={i18n}>
      <CertificateDetailScreen />
    </I18nextProvider>,
  );
}

describe('CertificateDetailScreen', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await i18n.changeLanguage('en');
    mockedUseLocalSearchParams.mockReturnValue({ id: 'cert-1' });
    mockedUseAuthSession.mockReturnValue({ user: SIGNED_IN_USER, isPending: false });
    mockedUseCertificateDownload.mockReturnValue(
      idleMutation() as ReturnType<typeof useCertificateDownload>,
    );
    mockedUseMyCertificates.mockReturnValue(
      certificatesQueryWith([OWNED_CERTIFICATE]) as ReturnType<typeof useMyCertificates>,
    );
  });

  it('renders the certificate found by id in useMyCertificates() data — never from route params', async () => {
    await renderScreen();

    expect(screen.getByTestId('certificate-detail-title')).toHaveTextContent('Constitutional Law');
    expect(screen.getByTestId('certificate-detail-code')).toHaveTextContent('K7H2M9QX4T3B');
  });

  it('shows ErrorState NOT_FOUND for a crafted/non-owned id, and renders no title at all', async () => {
    // The route only ever carries `id` — a crafted or stale link pointing at an id the
    // signed-in caller does not hold. `useMyCertificates()` legitimately has OTHER
    // certificates, just not this one.
    mockedUseLocalSearchParams.mockReturnValue({ id: 'not-mine' });
    mockedUseMyCertificates.mockReturnValue(
      certificatesQueryWith([OWNED_CERTIFICATE]) as ReturnType<typeof useMyCertificates>,
    );
    await renderScreen();

    expect(screen.getByTestId('certificate-detail-error')).toBeTruthy();
    expect(screen.queryByTestId('certificate-detail-title')).toBeNull();
    expect(screen.queryByText('Constitutional Law')).toBeNull();
  });

  it('shows ErrorState NOT_FOUND when signed out — same existence-opaque posture as the backend', async () => {
    mockedUseAuthSession.mockReturnValue({ user: null, isPending: false });
    mockedUseMyCertificates.mockReturnValue(
      certificatesQueryWith([]) as ReturnType<typeof useMyCertificates>,
    );
    await renderScreen();

    expect(screen.getByTestId('certificate-detail-error')).toBeTruthy();
  });

  it('shows loading, NOT a NOT_FOUND flash, while the session is still restoring (review round 3, item 1)', async () => {
    // `user` reads `null` while the session is pending, same as a genuine signed-out
    // visit — without an explicit `isPending` check this collapses into the same
    // `NOT_FOUND` branch a signed-out visit takes, for the split second before the
    // session resolves.
    mockedUseAuthSession.mockReturnValue({ user: null, isPending: true });
    mockedUseMyCertificates.mockReturnValue(
      certificatesQueryWith([]) as ReturnType<typeof useMyCertificates>,
    );
    await renderScreen();

    expect(screen.getByTestId('certificate-detail-loading')).toBeTruthy();
    expect(screen.queryByTestId('certificate-detail-error')).toBeNull();
  });

  it('opens the resolved https URL via Linking.openURL after a successful download', async () => {
    const openURLSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const mutateAsync = jest
      .fn()
      .mockResolvedValue({ url: 'https://minio.example.com/certs/abc.pdf?sig=xyz' });
    mockedUseCertificateDownload.mockReturnValue({
      ...idleMutation(),
      mutateAsync,
    } as ReturnType<typeof useCertificateDownload>);
    await renderScreen();

    await fireEvent.press(screen.getByTestId('certificate-open-pdf'));

    await waitFor(() => {
      expect(openURLSpy).toHaveBeenCalledWith('https://minio.example.com/certs/abc.pdf?sig=xyz');
    });
  });

  it('never opens a non-http(s) URL, even if one were somehow resolved', async () => {
    const openURLSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const mutateAsync = jest.fn().mockResolvedValue({ url: 'javascript:alert(1)' });
    mockedUseCertificateDownload.mockReturnValue({
      ...idleMutation(),
      mutateAsync,
    } as ReturnType<typeof useCertificateDownload>);
    await renderScreen();

    await fireEvent.press(screen.getByTestId('certificate-open-pdf'));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(openURLSpy).not.toHaveBeenCalled();
  });

  it('shares the verify link (WEB_URL/verify/{code}), not the certificate itself', async () => {
    const shareSpy = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    await renderScreen();

    await fireEvent.press(screen.getByTestId('certificate-share-link'));

    await waitFor(() => {
      expect(shareSpy).toHaveBeenCalledWith({
        message: 'http://localhost:4200/verify/K7H2M9QX4T3B',
      });
    });
  });

  it('hides "Share verification link" for a revoked certificate (review MINOR 7)', async () => {
    mockedUseMyCertificates.mockReturnValue(
      certificatesQueryWith([
        { ...OWNED_CERTIFICATE, revokedAt: '2026-09-01T00:00:00.000Z', revocationReason: 'Fraud' },
      ]) as ReturnType<typeof useMyCertificates>,
    );
    await renderScreen();

    expect(screen.getByTestId('certificate-detail-revoked')).toBeTruthy();
    expect(screen.queryByTestId('certificate-share-link')).toBeNull();
  });
});
