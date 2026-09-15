import '../global.css';
import '../src/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { I18nextProvider } from 'react-i18next';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useDropMeQueriesOnUserChange } from '../src/api/profile';
import i18n from '../src/i18n';

const queryClient = new QueryClient();

/**
 * No UI of its own — mounted once, inside `QueryClientProvider`, purely to run
 * `useDropMeQueriesOnUserChange` (`src/api/profile.ts`, review MAJOR B item 2): clears
 * every cached `['me', …]` query on sign-out or on a different account signing in on the
 * same device, so a second user session can never read the first one's stats/badges/
 * certificates cache. Needs to be a child of `QueryClientProvider` to call
 * `useQueryClient()` — `RootLayout` itself renders that provider, so it can't call the
 * hook at its own top level.
 */
function MeQueryCacheGuard() {
  useDropMeQueriesOnUserChange();
  return null;
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <I18nextProvider i18n={i18n}>
          <QueryClientProvider client={queryClient}>
            {/* Must render BEFORE <Stack> (review round 3, item 4): React commits
                children top-to-bottom within one commit, so this runs its
                user-change effect and any resulting `removeQueries` ahead of the
                screens below mounting their own `['me', …]` query subscriptions in
                that SAME commit — reversed, a just-started screen fetch could land
                right as `removeQueries` clears it. */}
            <MeQueryCacheGuard />
            <Stack screenOptions={{ headerShown: false }} />
          </QueryClientProvider>
        </I18nextProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
