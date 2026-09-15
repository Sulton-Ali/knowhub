import { Text, View } from 'react-native';

/** Shared skeleton for tabs not yet built out (Library, Search, Profile — Phase 8). */
export function PlaceholderScreen({ title }: { title: string }) {
  return (
    <View className="bg-page flex-1 items-center justify-center px-6">
      <Text className="text-ink text-xl font-semibold">{title}</Text>
    </View>
  );
}
