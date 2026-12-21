import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, useWindowDimensions, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Brand, Landscape } from '../../components/Illustration';
import { Button, Card, colors, ui } from '../../components/ui';
import { ApiError, checkHealth, isPreview } from '../../lib/api';
import type { Session } from '../../lib/session';
import { request, setSession, useSession } from '../../lib/use-session';

export function AccountForm({ mode }: { mode: 'login' | 'register' }) {
  const { width } = useWindowDimensions();
  const wide = width >= 870;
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
    <SafeAreaView style={styles.page}>
      <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.center} keyboardShouldPersistTaps="handled">
          <View style={[styles.wrap, wide && { flexDirection: 'row', maxWidth: 1020, alignItems: 'center', gap: 60 }]}>
            <View style={[styles.intro, wide && { flex: 1 }]}>
              <Brand />
              {wide && <Text style={styles.headline}>每天一点，{'\n'}把习惯融入日常。</Text>}
              <View style={[styles.scene, wide && { aspectRatio: 1.65 }]}><Landscape /></View>
            </View>
            <View style={[{ gap: 12 }, wide && { width: 380 }]}>
              <Card>
                <Text accessibilityRole="header" style={ui.title}>{register ? '创建账户' : '欢迎回来'}</Text>
                <Text style={ui.copy}>{register ? '注册后，选一个你想养成的习惯。' : '登录后，继续你的今日计划。'}</Text>
                {expired && <Text accessibilityLiveRegion="polite" style={ui.copy}>登录已失效，请重新登录。</Text>}
                {isPreview && <>
                  <Text style={ui.copy}>本机预览 · 仅输入测试资料</Text>
                  {register ? <Text style={ui.copy}>使用新的 @example.test 邮箱，密码填 WellLoopDemo!</Text>
                    : <Button secondary label="填入演示账号" disabled={busy} onPress={fillPreview} />}
                </>}
                <Text style={styles.label}>邮箱</Text>
                <View style={styles.input}>
                  <Ionicons name="mail-outline" size={20} color={colors.muted} />
                  <TextInput accessibilityLabel="邮箱" value={email} onChangeText={setEmail} editable={!busy}
                    autoComplete="email" keyboardType="email-address" autoCapitalize="none" autoCorrect={false}
                    placeholder="name@example.test" placeholderTextColor={colors.muted} style={styles.field} />
                </View>
                <Text style={styles.label}>密码</Text>
                <View style={styles.input}>
                  <Ionicons name="lock-closed-outline" size={20} color={colors.muted} />
                  <TextInput accessibilityLabel="密码" value={password} onChangeText={setPassword} editable={!busy}
                    autoComplete={register ? 'new-password' : 'current-password'} autoCapitalize="none" autoCorrect={false}
                    secureTextEntry={!visible} maxLength={128} onSubmitEditing={submit} placeholder={register ? '8–128 个字符' : '输入密码'}
                    returnKeyType="go" placeholderTextColor={colors.muted} style={styles.field} />
                  <Pressable accessibilityRole="button" accessibilityLabel={visible ? '隐藏密码' : '显示密码'}
                    onPress={() => setVisible(!visible)} style={styles.eye}>
                    <Ionicons name={visible ? 'eye-off-outline' : 'eye-outline'} size={21} color={colors.primary} />
                  </Pressable>
                </View>
                {error !== '' && <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text>}
                <View style={{ marginTop: 8 }}><Button label={busy ? '正在提交…' : register ? '注册并登录' : '登录'} busy={busy} onPress={submit} /></View>
                <Pressable accessibilityRole="button" disabled={busy} style={styles.link}
                  onPress={() => register ? router.canGoBack() ? router.back() : router.replace('/sign-in') : router.push('/register')}>
                  <Text style={ui.copy}>{register ? '已有账户？' : '第一次使用？'}</Text>
                  <Text style={styles.label}>{register ? '返回登录' : '创建账户'}</Text>
                </Pressable>
              </Card>
              {!register && <Pressable accessibilityRole="button" style={styles.link} disabled={checking} onPress={checkConnection}>
                <Ionicons name="pulse-outline" color={colors.muted} size={17} />
                <Text accessibilityLiveRegion="polite" style={ui.copy}>{checking ? '检查中…' : health || '检查后端连接'}</Text>
              </Pressable>}
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  wrap: { width: '100%', maxWidth: 450, gap: 18 },
  intro: { gap: 18 },
  scene: { aspectRatio: 2.1, width: '100%', overflow: 'hidden', borderRadius: 24 },
  headline: { fontSize: 42, lineHeight: 56, fontWeight: '800', color: colors.primary },
  label: { color: colors.primary, fontWeight: '700', fontSize: 15 },
  input: { ...ui.row, backgroundColor: '#F8FAF7', borderRadius: 14, borderColor: colors.border, borderWidth: 1, paddingLeft: 14, gap: 8 },
  field: { flex: 1, minWidth: 0, minHeight: 50, fontSize: 16, color: colors.text, paddingHorizontal: 6 },
  eye: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  link: { ...ui.row, justifyContent: 'center', gap: 6, minHeight: 48 },
});
