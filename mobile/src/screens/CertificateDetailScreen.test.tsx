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
  profileErrorCode: jest.requireActual('../api/profile').profileErrorCode,
}));

import { useLocalSearchParams } from 'expo-router';

import i18n from '../i18n';
import CertificateDetailScreen from '../../app/certificates/[id]';
import { useCertificateDownload } from '../api/profile';

const mockedUseLocalSearchParams = useLocalSearchParams as jest.Mock;
const mockedUseCertificateDownload = useCertificateDownload as jest.MockedFunction<
  typeof useCertificateDownload
>;

const BASE_PARAMS = {
  id: 'cert-1',
  title: 'Constitutional Law',
  code: 'K7H2M9QX4T3B',
  issuedAt: '2026-08-04T10:30:00.000Z',
  scorePercent: '85',
  revokedAt: '',
  revocationReason: '',
};

function idleMutation(): Partial<ReturnType<typeof useCertificateDownload>> {
  return {
    mutateAsync: jest.fn(),
    isPending: false,
    isError: false,
    error: null,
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
    mockedUseLocalSearchParams.mockReturnValue(BASE_PARAMS);
    mockedUseCertificateDownload.mockReturnValue(
      idleMutation() as ReturnType<typeof useCertificateDownload>,
    );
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

  it('falls back to an error state when required route params are missing (no by-id endpoint)', async () => {
    mockedUseLocalSearchParams.mockReturnValue({ id: 'cert-1' });
    await renderScreen();

    expect(screen.getByTestId('certificate-detail-error')).toBeTruthy();
  });
});
