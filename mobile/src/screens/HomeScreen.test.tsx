import ru from '@knowhub/i18n/ru.json';
import uz from '@knowhub/i18n/uz.json';
import { render, screen } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';

import i18n from '../i18n';
import HomeScreen from '../../app/(tabs)/index';

describe('HomeScreen', () => {
  it('renders the translated app name and subtitle for uz (device locale)', async () => {
    await i18n.changeLanguage('uz');

    await render(
      <I18nextProvider i18n={i18n}>
        <HomeScreen />
      </I18nextProvider>,
    );

    expect(screen.getByText(uz.common.appName)).toBeTruthy();
    expect(screen.getByText(uz.home.heroSubtitle)).toBeTruthy();
  });

  it('switches to the translated subtitle for ru when the device locale is ru', async () => {
    await i18n.changeLanguage('ru');

    await render(
      <I18nextProvider i18n={i18n}>
        <HomeScreen />
      </I18nextProvider>,
    );

    expect(screen.getByText(ru.home.heroSubtitle)).toBeTruthy();
  });
});
