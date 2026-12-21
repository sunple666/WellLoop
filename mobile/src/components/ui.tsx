import type { PropsWithChildren } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { colors } from '../features/b/theme';
export { colors };

export function Button({ label, onPress, busy = false, disabled = false, secondary = false }: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  secondary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: disabled || busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [ui.button, secondary && ui.secondary, (pressed || busy || disabled) && ui.dimmed]}
    >
      {busy && <ActivityIndicator color={secondary ? colors.primary : colors.surface} />}
      <Text style={[ui.label, secondary && ui.secondaryLabel]}>{label}</Text>
    </Pressable>
  );
}

export function Card({ children }: PropsWithChildren) {
  return <View style={ui.card}>{children}</View>;
}

export function ScreenState({ message, loading = false, onRetry }: {
  message: string;
  loading?: boolean;
  onRetry?: () => void;
}) {
  return (
    <View style={ui.state}>
      {loading && <ActivityIndicator color={colors.primary} />}
      <Text accessibilityLiveRegion="polite" style={ui.message}>{message}</Text>
      {onRetry && <Button label="重试" onPress={onRetry} />}
    </View>
  );
}

export const ui = StyleSheet.create({
  button: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 12, borderRadius: 14, backgroundColor: colors.primary },
  label: { flexShrink: 1, color: colors.surface, textAlign: 'center', fontWeight: '700', fontSize: 16 },
  secondary: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  secondaryLabel: { color: colors.primary },
  dimmed: { opacity: 0.72 },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, padding: 16, borderRadius: 20, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { color: colors.primary, fontWeight: '800', fontSize: 28 },
  section: { color: colors.text, fontWeight: '700', fontSize: 18 },
  copy: { color: colors.muted, fontSize: 15, lineHeight: 23 },
  field: { minWidth: 0, minHeight: 50, fontSize: 16, color: colors.text, padding: 12, borderWidth: 1, borderColor: '#C3CFC5', backgroundColor: '#FFF', borderRadius: 13 },
  state: { flex: 1, justifyContent: 'center', gap: 16, padding: 24, backgroundColor: colors.background },
  message: { textAlign: 'center', color: colors.text },
});
