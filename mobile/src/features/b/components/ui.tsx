/**
 * B 的公共界面组件。
 * 视觉：浅米白背景、深绿主色、圆角卡片；正文对比度≥4.5:1。
 * 无障碍：状态使用文字 + 图形符号双重编码；触控目标≥48dp；
 *        支持系统字体放大（allowFontScaling 默认开启）与屏幕阅读（accessibilityRole/Label）。
 */
import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { colors, ui } from '../../../components/ui';

/** 状态图形符号：与文字并用，避免只靠颜色传达。 */
export const statusIcon = {
  loading: '◌',
  empty: '—',
  error: '!',
  degraded: '△',
  conflict: '≠',
  processing: '…',
  canceled: '×',
  success: '✓',
  pending: '○',
  info: 'i',
} as const;

export const DEMO_BANNER = '演示数据 · 非真实提交';

export function Screen({
  wide = false,
  title,
  subtitle,
  demo = false,
  loading = false,
  error,
  onRetry,
  children,
}: {
  wide?: boolean;
  title: string;
  subtitle?: string;
  demo?: boolean;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  children: ReactNode;
}) {
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content,wide && {maxWidth: 1020}]}
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      accessible={false}
    >
      <Text style={styles.h1} accessibilityRole="header">{title}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      {demo ? (
        <StateLine
          tone="warning"
          icon={statusIcon.degraded}
          text={DEMO_BANNER}
          accessibilityLabel={`提示：${DEMO_BANNER}，本页数据不会真实提交`}
        />
      ) : null}
      {loading ? (
        <View style={styles.center} accessibilityLiveRegion="polite">
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.body}>正在加载，请稍候…</Text>
        </View>
      ) : null}
      {error ? (
        <StateLine
          tone="error"
          icon={statusIcon.error}
          text={`${error}`}
          accessibilityLabel={`操作提示，${error}`}
        />
      ) : null}
      {error && !loading && onRetry ? (
        <Button label="重新加载" onPress={onRetry} variant="secondary" />
      ) : null}
      {!loading && children}
    </ScrollView>
  );
}

export function Card({
  title,
  children,
  accessibilityLabel,
}: {
  title?: string;
  children: ReactNode;
  accessibilityLabel?: string;
}) {
  return (
    <View style={styles.card} accessibilityLabel={accessibilityLabel}>
      {title ? <Text style={styles.cardTitle} accessibilityRole="header">{title}</Text> : null}
      {children}
    </View>
  );
}

/** 统一的状态行：文字 + 图形符号双重编码。 */
export function StateLine({
  tone = 'info',
  icon,
  text,
  accessibilityLabel,
}: {
  tone?: 'info' | 'success' | 'warning' | 'error' | 'neutral';
  icon: string;
  text: string;
  accessibilityLabel?: string;
}) {
  const color =
    tone === 'error'
      ? colors.danger
      : tone === 'warning'
        ? '#6B4E00'
        : tone === 'success'
          ? colors.primary
          : tone === 'neutral'
            ? '#3A463F'
            : colors.info;
  return (
    <View
      style={[styles.stateRow, { borderColor: color }]}
      accessible
      accessibilityLabel={accessibilityLabel ?? text}
      accessibilityLiveRegion="polite"
    >
      <Text style={[styles.stateIcon, { color }]}>{icon}</Text>
      <Text style={[styles.stateText, { color }]}>{text}</Text>
    </View>
  );
}

export function SourceLine({
  title,
  version,
  reviewedAt,
  url,
}: {
  title: string;
  version: number;
  reviewedAt: string;
  url?: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <View style={styles.sourceBox}>
      <Text style={styles.sourceText}>审核于 {formatDate(reviewedAt)} · 版本 {version}</Text>
      {url?.startsWith('https://') ? <Pressable accessibilityRole="link" style={{ minHeight: 48, justifyContent: 'center' }}
        onPress={() => Linking.openURL(url).catch(() => setFailed(true))}>
        <Text style={styles.sourceUrl}>{title} ↗</Text>
        {failed && <Text selectable style={styles.sourceText}>{url}</Text>}
      </Pressable> : <Text style={styles.sourceText}>{title}</Text>}
    </View>
  );
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().slice(0, 10);
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  loading?: boolean;
  accessibilityHint?: string;
}) {
  const background =
    variant === 'danger'
      ? '#8A2A2A'
      : variant === 'secondary'
        ? colors.surface
        : colors.primary;
  const foreground = variant === 'secondary' ? colors.primary : '#FFFFFF';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: background, borderColor: variant === 'secondary' ? colors.border : background },
        pressed && !disabled && !loading ? styles.pressed : null,
        disabled || loading ? styles.disabled : null,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={foreground} />
      ) : (
        <Text style={[styles.buttonLabel, { color: foreground }]}>{label}</Text>
      )}
    </Pressable>
  );
}

/** 单选组：用于目标主题、方案选择、自主权级别等。 */
export function ChoiceGroup<T extends string>({
  compact = false,
  label,
  options,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  compact?: boolean;
  options: { value: T; label: string; icon?: string }[];
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <View style={{ gap: 8 }} accessibilityLabel={label}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={compact ? {flexDirection:"row",flexWrap:"wrap",gap:8} : {gap:8}}>
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            style={[styles.choice, compact && {flexBasis:"47%",flexGrow:1,minWidth:210,paddingVertical:8}, selected ? styles.choiceSelected : null]}
          >
            <Text style={styles.choiceText}>
              {selected ? '✓ ' : '○ '}
              {option.icon ? `${option.icon} ` : ''}
              {option.label}
            </Text>
          </Pressable>
        );
      })}
      </View>
    </View>
  );
}

/** 开关：单项自主权只能收窄，关闭后不可由 B 页面自行打开（由 onChange 约束）。 */
export function ToggleRow({
  label,
  description,
  value,
  onChange,
  canEnable = true,
  disabled = false,
}: {
  label: string;
  description?: string;
  value: boolean;
  onChange: (next: boolean) => void;
  canEnable?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      disabled={disabled || (!value && !canEnable)}
      accessibilityState={{ checked: value, disabled: disabled || (!value && !canEnable) }}
      accessibilityHint={canEnable ? undefined : '该项已按更保守策略锁定，不能在当前页面重新开启'}
      onPress={() => {
        if (value || canEnable) onChange(!value);
      }}
      style={[styles.toggleRow, (disabled || (!value && !canEnable)) && styles.disabled]}
    >
      <Text style={styles.toggleText}>{value ? '☑' : '☐'} {label}</Text>
      {description ? <Text style={styles.helpText}>{description}</Text> : null}
    </Pressable>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <Text style={styles.sectionTitle} accessibilityRole="header">
      {children}
    </Text>
  );
}

export function KeyValue({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.kvRow} accessible accessibilityLabel={`${label}：${value}`}>
      <Text style={styles.kvLabel}>{label}</Text>
      <Text style={styles.kvValue}>{value}</Text>
    </View>
  );
}

export function Divider() {
  return <View style={styles.divider} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { maxWidth: 600, width: '100%', alignSelf: 'center', flexGrow: 1, padding: 18, paddingBottom: 38, gap: 16 },
  h1: { fontSize: 28, fontWeight: '800', color: colors.primary },
  subtitle: { fontSize: 15, color: colors.muted, lineHeight: 23, marginTop: -6 },
  center: { alignItems: 'center', padding: 20, gap: 8 },
  body: { fontSize: 16, color: '#1F2A24' },
  card: ui.card,
  cardTitle: { fontSize: 18, fontWeight: '700', color: colors.primary },
  stateRow: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    borderLeftWidth: 3,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: colors.surface,
    borderRadius: 10,
  },
  stateIcon: { fontSize: 18, fontWeight: '700', minWidth: 20 },
  stateText: { flex: 1, fontSize: 15, lineHeight: 21 },
  sourceBox: { borderTopWidth: 1, borderColor: colors.border, paddingTop: 10 },
  sourceText: { fontSize: 14, color: '#334039' },
  sourceUrl: { fontSize: 14, lineHeight: 20, color: colors.primary, fontWeight: '600' },
  button: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12, paddingVertical: 10,
  },
  pressed: { opacity: 0.82 },
  disabled: { opacity: 0.5 },
  buttonLabel: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  fieldLabel: { fontSize: 15, fontWeight: '600', color: '#1F2A24' },
  choice: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, borderColor: '#C9D4CB', borderRadius: 10 },
  choiceSelected: { borderWidth: 2, borderColor: colors.primary, backgroundColor: '#EDF4EF' },
  choiceText: { fontSize: 16, color: '#1F2A24' },
  toggleRow: { minHeight: 52, paddingVertical: 6, justifyContent: 'center', gap: 2 },
  toggleText: { fontSize: 16, color: '#1F2A24' },
  helpText: { fontSize: 14, color: '#3A463F' },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: colors.primary },
  kvRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  kvLabel: { fontSize: 15, color: '#3A463F' },
  kvValue: { fontSize: 15, color: '#1F2A24', fontWeight: '600', flex: 1, textAlign: 'right' },
  divider: { height: 1, backgroundColor: '#D8E0D9' },
});
