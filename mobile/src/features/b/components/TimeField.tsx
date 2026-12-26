import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, ui } from '../../../components/ui';

const HOURS = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'));
const MINUTES = Array.from({ length: 12 }, (_, index) => String(index * 5).padStart(2, '0'));

function parse(value: string): { hour: string; minute: string } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return { hour: '18', minute: '00' };
  return { hour: match[1], minute: match[2] };
}

/** Selectable HH:mm field instead of free-text typing. */
export function TimeField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = parse(value);
  const minuteOptions = [...new Set([...MINUTES, current.minute])].sort();
  function choose(hour: string, minute: string) {
    onChange(`${hour}:${minute}`);
  }
  return <>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={() => setOpen(true)}
      style={[ui.field, { justifyContent: 'center' }, disabled && { opacity: 0.55 }]}
    >
      <Text style={{ color: colors.text, fontSize: 16 }}>{value || '选择时间'}</Text>
    </Pressable>
    <Modal transparent visible={open} animationType="fade" onRequestClose={() => setOpen(false)}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="关闭时间选择" onPress={() => setOpen(false)} />
        <View style={styles.sheet} accessibilityViewIsModal>
          <Text style={styles.title}>{label}</Text>
          <ScrollView style={{ maxHeight: 320 }}>
            <Text style={ui.copy}>小时</Text>
            <View style={styles.grid}>
              {HOURS.map(hour => (
                <Pressable key={hour} accessibilityRole="button" accessibilityLabel={hour + '时'}
                  onPress={() => choose(hour, current.minute)}
                  style={[styles.option, current.hour === hour && styles.selected]}>
                  <Text style={[styles.optionText, current.hour === hour && styles.selectedText]}>{hour}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={ui.copy}>分钟</Text>
            <View style={styles.grid}>
              {minuteOptions.map(minute => (
                <Pressable key={minute} accessibilityRole="button" accessibilityLabel={minute + '分'}
                  onPress={() => choose(current.hour, minute)}
                  style={[styles.option, current.minute === minute && styles.selected]}>
                  <Text style={[styles.optionText, current.minute === minute && styles.selectedText]}>{minute}</Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
          <Pressable accessibilityRole="button" accessibilityLabel="完成选择" onPress={() => setOpen(false)}
            style={styles.done}>
            <Text style={styles.doneText}>完成（{current.hour}:{current.minute}）</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  sheet: { width: '100%', maxWidth: 420, maxHeight: '85%', backgroundColor: colors.background, borderRadius: 18, padding: 18, gap: 12 },
  title: { fontSize: 18, fontWeight: '700', color: colors.text },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  option: { width: 48, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.mint },
  selected: { backgroundColor: colors.primary },
  optionText: { color: colors.primary, fontWeight: '600', fontSize: 15 },
  selectedText: { color: '#FFFFFF' },
  done: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  doneText: { color: '#FFFFFF', fontWeight: '700', fontSize: 16 },
});
