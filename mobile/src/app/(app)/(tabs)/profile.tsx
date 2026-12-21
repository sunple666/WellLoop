import { ScrollView, Text } from 'react-native';
import { Button, Card, colors } from '../../../components/ui';
import { supported } from '../../../features/today/notifications';
import { useToday } from '../../../features/today/TodayProvider';
import { AccountSection } from '../../../features/account/AccountSection';

export default function Profile() {
  const { enabled, reminderStatus, toggleReminders, state } = useToday();
  const prefs = state.preferences;
  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: 20, gap: 16 }}>
      <AccountSection />
      <Card>
        <Text style={{ color: colors.primary, fontSize: 18, fontWeight: '700' }}>行动提醒</Text>
        {prefs && <Text style={{ color: colors.muted }}>{prefs.timezone} · 每天最多 {prefs.reminderLimit} 次
          {prefs.quietHours ? ' · 免打扰 ' + prefs.quietHours.start + '–' + prefs.quietHours.end : ''}</Text>}
        <Text style={{ color: colors.muted }}>{supported ? reminderStatus : '本地提醒可在 Android 设备上开启。'}</Text>
        {supported && <Button secondary={enabled} label={enabled ? '关闭本机提醒' : '开启本机提醒'} onPress={toggleReminders} />}
      </Card>
    </ScrollView>
  );
}
