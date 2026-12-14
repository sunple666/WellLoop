import { useState } from 'react';
import { ScrollView, Text, StyleSheet } from 'react-native';
import { checkHealth } from '../lib/api';
import { Button, Card, colors } from './ui';

export function PlaceholderScreen({ title, description = '页面开发中。' }: {
  title: string;
  description?: string;
}) {
  const [status, setStatus] = useState('尚未检查后端连接');
  const [loading, setLoading] = useState(false);
  async function connect() {
    setLoading(true);
    try { await checkHealth(); setStatus('后端连接正常'); }
    catch (e) { setStatus(e instanceof Error ? e.message : '连接失败'); }
    finally { setLoading(false); }
  }
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      <Text style={styles.body}>{description}</Text>
      <Card>
        <Text accessibilityLiveRegion="polite" style={styles.body}>{status}</Text>
        <Button label={loading ? '检查中…' : '检查后端连接'} busy={loading} onPress={connect} />
      </Card>
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, gap: 20, backgroundColor: colors.background },
  title: { fontSize: 24, fontWeight: '700', color: colors.primary },
  body: { color: colors.text },
});
