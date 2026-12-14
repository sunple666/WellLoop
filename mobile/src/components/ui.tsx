import type { PropsWithChildren } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

export const colors = {
  background: '#FAF7EF',
  surface: '#FFFFFF',
  primary: '#174D38',
  text: '#20342C',
  muted: '#50675D',
  border: '#DDE5DC',
};

export function Button({ label, onPress, busy = false }: {
  label: string;
  onPress: () => void;
  busy?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.button, (pressed || busy) && styles.dimmed]}
    >
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

export function Card({ children }: PropsWithChildren) {
  return <View style={styles.card}>{children}</View>;
}

export function ScreenState({ message, loading = false, onRetry }: {
  message: string;
  loading?: boolean;
  onRetry?: () => void;
}) {
  return (
    <View style={styles.state}>
      {loading && <ActivityIndicator color={colors.primary} />}
      <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text>
      {onRetry && <Button label="重试" onPress={onRetry} />}
    </View>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 48, justifyContent: 'center', padding: 12, borderRadius: 12, backgroundColor: colors.primary },
  label: { color: colors.surface, textAlign: 'center', fontWeight: '600' },
  dimmed: { opacity: 0.72 },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, padding: 16, borderRadius: 16, gap: 12 },
  state: { flex: 1, justifyContent: 'center', gap: 16, padding: 24, backgroundColor: colors.background },
  message: { textAlign: 'center', color: colors.text },
});
