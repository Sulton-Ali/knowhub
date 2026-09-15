import { useTranslation } from 'react-i18next';

import { PlaceholderScreen } from '../../src/components/PlaceholderScreen';

export default function SearchScreen() {
  const { t } = useTranslation();
  return <PlaceholderScreen title={t('nav.search')} />;
}
