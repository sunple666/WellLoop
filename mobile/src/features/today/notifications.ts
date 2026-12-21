import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import type { Preferences, TodayResult } from '@wellloop/contracts/types';
import { remindersFor, type Alarm } from './reminders';
import { readCache, removeCache, writeCache } from './storage';

const channelId = 'wellloop-actions';
export const supported = Platform.OS === 'android';
if (supported) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false,
    }),
  });
}

export async function requestPermission() {
  await Notifications.setNotificationChannelAsync(channelId, {
    name: '行动提醒', importance: AndroidImportance.DEFAULT,
  });
  return (await Notifications.requestPermissionsAsync()).granted;
}

export function listenForReminder(open: (id: string) => void) {
  if (!supported) return;
  function handle(response: Notifications.NotificationResponse) {
    const request = response.notification.request;
    const id = request.content.data?.instanceId;
    if (typeof id !== 'string' || request.identifier !== 'wellloop-' + id) return;
    Notifications.clearLastNotificationResponse();
    open(id);
  }
  const last = Notifications.getLastNotificationResponse();
  if (last) handle(last);
  const subscription = Notifications.addNotificationResponseReceivedListener(handle);
  return () => subscription.remove();
}

let pending = Promise.resolve();
function serialize<T>(work: () => Promise<T>) {
  const result = pending.then(work);
  pending = result.then(() => {}, () => {});
  return result;
}

interface Ledger { spent: number; alarms: Alarm[]; skipped: Record<string, string> }
type Schedule = Record<string, Ledger>;

export function cancelAccount(key: string) {
  return serialize(async () => {
    if (!supported) return;
    await Notifications.cancelAllScheduledNotificationsAsync();
    await Notifications.dismissAllNotificationsAsync();
    Notifications.clearLastNotificationResponse();
    removeCache(key + ':alarms');
  });
}

export function reschedule(key: string, enabled: boolean, days: TodayResult[], prefs?: Preferences) {
  return serialize(async () => {
    if (!supported) return '本地提醒仅支持 Android。';
    const allowed = enabled && (await Notifications.getPermissionsAsync()).granted;
    const channel = allowed ? await Notifications.getNotificationChannelAsync(channelId) : null;
    const muted = channel?.importance === AndroidImportance.NONE;
    const reason = !enabled ? '提醒已关闭' : !allowed ? '未获通知权限，请在系统设置中开启'
      : muted ? '系统已关闭行动提醒频道' : !prefs ? '等待时间偏好' : !days.length ? '暂无安排' : '';
    const ledgerKey = key + ':alarms';
    const previous: Schedule = JSON.parse(readCache(ledgerKey) ?? '{}');
    const next: Schedule = {};
    const now = Date.now();
    const reasons = new Set<string>();
    let count = 0;
    await Notifications.cancelAllScheduledNotificationsAsync();
    for (const day of days) {
      const old = previous[day.date];
      const spent = old ? old.spent + old.alarms.filter(alarm => Date.parse(alarm.at) <= now).length : 0;
      const plan = prefs && !reason ? remindersFor(day, prefs, spent, now) : { alarms: [], skipped: {} };
      next[day.date] = { spent, alarms: [], skipped: plan.skipped };
      Object.values(plan.skipped).forEach(value => reasons.add(value));
      for (const alarm of plan.alarms) {
        await Notifications.scheduleNotificationAsync({
          identifier: 'wellloop-' + alarm.id,
          content: { title: 'WellLoop · 行动提醒', body: alarm.title, data: { instanceId: alarm.id } },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(alarm.at), channelId },
        });
        next[day.date].alarms.push(alarm);
        count++;
      }
    }
    writeCache(ledgerKey, JSON.stringify(next));
    writeCache(key + ':status', reason || Array.from(reasons).join('、'));
    return reason || '已安排 ' + count + ' 条提醒' + (reasons.size ? ' · 未安排原因包括' + Array.from(reasons).join('、') : '');
  });
}
