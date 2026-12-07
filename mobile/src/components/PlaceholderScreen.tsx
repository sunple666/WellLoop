import { useState } from 'react';
import { ScrollView, Text, Pressable, StyleSheet } from 'react-native';
import { checkHealth } from '../lib/api';
export function PlaceholderScreen({ title }: { title: string }) {
  const [status, setStatus] = useState('尚未检查后端连接');
  const [loading, setLoading] = useState(false);
  async function connect() {
    setLoading(true);
    try { await checkHealth(); setStatus('后端连接正常'); }
    catch (e) { setStatus(e instanceof Error ? e.message : '连接失败'); }
    finally { setLoading(false); }
  }
  return <ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.title}>{title}</Text>
    <Text>功能待开发。当前为工程基础版本，尚未接入账户、计划、记录或 AI 服务。</Text>
    <Text accessibilityLiveRegion="polite">{status}</Text>
    <Pressable accessibilityRole="button" disabled={loading} onPress={connect} style={styles.button}>
      <Text style={styles.label}>{loading ? '检查中…' : '检查后端连接'}</Text>
    </Pressable>
  </ScrollView>;
}
const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, gap: 20, backgroundColor: '#FAF7EF' },
  title: { fontSize: 24, color: '#174D38' },
  button: { minHeight: 52, padding: 16, backgroundColor: '#174D38', borderRadius: 12 },
  label: { color: 'white', textAlign: 'center' },
});
