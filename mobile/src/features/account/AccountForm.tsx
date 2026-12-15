import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Button, Card, colors } from '../../components/ui';
import { ApiError, checkHealth, isPreview } from '../../lib/api';
import type { Session } from '../../lib/session';
import { request, setSession, useSession } from '../../lib/use-session';

export function AccountForm({ mode }: { mode: 'login' | 'register' }) {
  const register = mode === 'register';
  const session = useSession();
  const expired = session.status === 'signedOut' && session.reason === 'expired';
  const inFlight = useRef(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [health, setHealth] = useState('');
  const [busy, setBusy] = useState(false);

  function fillPreview() {
    setEmail('demo@example.test');
    setPassword('WellLoopDemo!');
    setError('');
  }

  async function submit() {
    if (inFlight.current) return;
    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError('请输入有效的邮箱地址。');
      return;
    }
    if (password.length < 8 || password.length > 128) {
      setError('密码长度须为 8–128 个字符。');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await request<Session>(register ? '/auth/register' : '/auth/login', {
        auth: 'none', method: 'POST', body: { email: normalizedEmail, password },
      });
      await setSession(result);
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'INVALID_CREDENTIALS') {
        setError('邮箱或密码不正确。');
      } else if (failure instanceof ApiError && failure.code === 'EMAIL_IN_USE') {
        setError('该邮箱已注册，请直接登录。');
      } else {
        setError(failure instanceof Error ? failure.message : '提交失败，请重试。');
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function checkConnection() {
    setChecking(true);
    try {
      await checkHealth();
      setHealth('后端连接正常');
    } catch (failure) {
      setHealth(failure instanceof Error ? failure.message : '连接失败');
    } finally {
      setChecking(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={styles.title}>{register ? '创建账户' : '欢迎使用 WellLoop'}</Text>
        {expired && <Text accessibilityLiveRegion="polite" style={styles.body}>登录已失效，请重新登录。</Text>}
        {isPreview && (
          <Card>
            <Text style={styles.body}>本机预览 · 仅输入测试资料</Text>
            {register
              ? <Text style={styles.body}>使用新的 @example.test 邮箱，密码填 WellLoopDemo!</Text>
              : <Button secondary label="填入演示账号" disabled={busy} onPress={fillPreview} />}
          </Card>
        )}
        <Card>
          <Text style={styles.label}>邮箱</Text>
          <TextInput accessibilityLabel="邮箱" value={email} onChangeText={setEmail} editable={!busy}
            autoComplete="email" keyboardType="email-address" autoCapitalize="none" autoCorrect={false}
            placeholder="name@example.test" placeholderTextColor={colors.muted} style={styles.field} />
          <Text style={styles.label}>密码</Text>
          <TextInput accessibilityLabel="密码" value={password} onChangeText={setPassword} editable={!busy}
            autoComplete={register ? 'new-password' : 'current-password'} autoCapitalize="none" autoCorrect={false}
            secureTextEntry={!visible} maxLength={128} onSubmitEditing={submit}
            returnKeyType="go" style={styles.field} />
          <Button secondary label={visible ? '隐藏密码' : '显示密码'} disabled={busy} onPress={() => setVisible(!visible)} />
          {error !== '' && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
          <Button label={busy ? '正在提交…' : register ? '注册并登录' : '登录'} busy={busy} onPress={submit} />
        </Card>
        <Button secondary label={register ? '返回登录' : '创建账户'} disabled={busy}
          onPress={() => register ? router.replace('/sign-in') : router.push('/register')} />
        {!register && (
          <View style={styles.connection}>
            <Button secondary label={checking ? '检查中…' : '检查后端连接'} busy={checking} onPress={checkConnection} />
            {health !== '' && <Text accessibilityLiveRegion="polite" style={styles.body}>{health}</Text>}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 520, alignSelf: 'center', padding: 20, gap: 16 },
  title: { color: colors.primary, fontSize: 28, fontWeight: '700' },
  body: { color: colors.text, lineHeight: 22 },
  label: { color: colors.text, fontWeight: '600' },
  field: { minHeight: 48, borderColor: colors.border, borderWidth: 1, borderRadius: 10, padding: 12, color: colors.text },
  error: { color: '#963523' },
  connection: { gap: 8 },
});
