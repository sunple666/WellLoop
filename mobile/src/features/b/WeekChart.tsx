import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { WeekStats } from '@wellloop/contracts/types';
import { colors, ui } from '../../components/ui';
import { ProgressRing } from '../../components/Illustration';
import { Card } from './components/ui';
import { reasonCodeLabels } from './viewmodels';

export function ReviewTabs({
  selected,
  onSelect,
  disabled,
}: {
  selected: string;
  onSelect: (tab: 'overview' | 'analysis' | 'options') => void;
  disabled: boolean;
}) {
  return (
    <View accessibilityRole="tablist" style={styles.steps}>
      {(
        [
          ['overview', '本周表现'],
          ['analysis', '原因分析'],
          ['options', '调整方案'],
        ] as const
      ).map(([tab, title]) => (
        <Pressable
          key={tab}
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === selected, disabled }}
          disabled={disabled}
          onPress={() => onSelect(tab)}
          style={({ pressed }) => [
            styles.step,
            selected === tab && styles.current,
            pressed && { opacity: 0.75 },
          ]}
        >
          <Text style={{ fontSize: 14, fontWeight: '700', color: tab === selected ? '#FFF' : colors.muted }}>
            {title}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export function weekRange(stats: WeekStats) {
  const date = new Date(stats.weekStart + 'T00:00:00Z');
  const format = () => date.getUTCMonth() + 1 + ' 月 ' + date.getUTCDate() + ' 日';
  const start = format();
  date.setUTCDate(date.getUTCDate() + 6);
  return start + ' — ' + format();
}

type Detail = NonNullable<WeekStats['breakdown']>;
const days = ['一', '二', '三', '四', '五', '六', '日'];
const shades = ['#217C5B', '#E9AC55', '#CBD9D3'];
const pct = (n: number) => Math.round(n * 100) + '%';
export function shiftWeek(start: string, count: number) {
  const d = new Date(start + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + count * 7);
  return d.toISOString().slice(0, 10);
}
export function WeekPicker({
  stats,
  history,
  select,
}: {
  stats: WeekStats;
  history: boolean;
  select: (date?: string) => void;
}) {
  return (
    <View style={[ui.row, { justifyContent: 'space-between', gap: 4 }]}>
      <Pressable
        style={s.arrow}
        accessibilityRole="button"
        accessibilityLabel="上一周"
        onPress={() => select(shiftWeek(stats.weekStart, -1))}
      >
        <Ionicons name="chevron-back" size={19} color={colors.primary} />
      </Pressable>
      <View style={{ alignItems: 'center', flex: 1 }}>
        <Text style={s.strong}>{weekRange(stats).replaceAll(' ', '')}</Text>
        {history && (
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => select()}>
            <Text style={s.label}>回到本周</Text>
          </Pressable>
        )}
      </View>
      <Pressable
        style={[s.arrow, !history && { opacity: 0.35 }]}
        accessibilityRole="button"
        accessibilityLabel="下一周"
        disabled={!history}
        onPress={() => select(shiftWeek(stats.weekStart, 1))}
      >
        <Ionicons name="chevron-forward" size={19} color={colors.primary} />
      </Pressable>
    </View>
  );
}

function CalendarBars({ data }: { data: Detail }) {
  const [selected, setSelected] = useState<number | null>(null);
  const max = Math.max(1, ...data.daily.map((d) => d.due));
  const day = selected === null ? null : data.daily[selected];
  return (
    <Card title="每日执行情况">
      <View style={[ui.row, { flexWrap: 'wrap' }]}>
        {['已完成', '已跳过', '其他未完成'].map((name, i) => (
          <Text key={name} style={s.small}>
            <Text style={{ color: shades[i] }}>● </Text>
            {name}
          </Text>
        ))}
      </View>
      <View style={{ flexDirection: 'row' }}>
        {data.daily.map((d, i) => {
          const parts = [d.completed, d.skipped, d.due - d.completed - d.skipped];
          const current = d.date === data.today;
          return (
            <Pressable
              key={d.date}
              accessibilityRole="button"
              accessibilityLabel={
                '周' + days[i] + '，到期' + d.due + '项，完成' + d.completed + '项，跳过' + d.skipped + '项'
              }
              onPress={() => setSelected(selected === i ? null : i)}
              style={{
                flex: 1,
                alignItems: 'center',
                borderRadius: 10,
                paddingVertical: 6,
                backgroundColor: selected === i ? colors.mint : 'transparent',
              }}
            >
              <View style={{ height: 121, justifyContent: 'flex-end', alignItems: 'center' }}>
                <Text style={s.label}>{d.due ? d.completed + '/' + d.due : '—'}</Text>
                <View
                  style={{
                    marginTop: 7,
                    borderRadius: 6,
                    overflow: 'hidden',
                    width: 22,
                    flexDirection: 'column-reverse',
                  }}
                >
                  {parts.map((n, j) => (
                    <View key={j} style={{ height: (n / max) * 88, backgroundColor: shades[j] }} />
                  ))}
                  {!d.due && <View style={{ backgroundColor: colors.border, height: 3 }} />}
                </View>
              </View>
              <Text style={[s.small, { marginTop: 9 }, current && s.label]}>{current ? '今' : days[i]}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={s.small}>
        {day
          ? day.date.slice(5) +
            '  ·  ' +
            (day.due
              ? '完成 ' +
                day.completed +
                '，跳过 ' +
                day.skipped +
                '，其他未完成 ' +
                (day.due - day.completed - day.skipped)
              : '暂无到期行动')
          : '柱顶为完成数 / 到期数，点选某天查看明细。'}
      </Text>
    </Card>
  );
}

function Bar({
  title,
  value,
  ratio,
  color = colors.accent,
}: {
  title: string;
  value: string;
  ratio: number;
  color?: string;
}) {
  return (
    <View style={{ gap: 7 }}>
      <View style={ui.row}>
        <Text style={[ui.copy, { flex: 1 }]}>{title}</Text>
        <Text style={s.strong}>{value}</Text>
      </View>
      <View style={s.track}>
        <View style={{ height: 8, borderRadius: 5, backgroundColor: color, width: `${ratio * 100}%` }} />
      </View>
    </View>
  );
}

function Hero({ stats, previous }: { stats: WeekStats; previous?: WeekStats }) {
  const { dueCount, completedCount, completionRate, breakdown: d } = stats;
  const delta =
    completionRate !== null && previous?.completionRate != null
      ? Math.round((completionRate - previous.completionRate) * 100)
      : null;
  const skipped = d?.daily.reduce((sum, day) => sum + day.skipped, 0) ?? 0;
  const metrics = d
    ? [
        ['完成', completedCount],
        ['跳过', skipped],
        ['其他未完成', dueCount - completedCount - skipped],
      ]
    : [
        ['已到期', dueCount],
        ['完成', completedCount],
        ['未完成', dueCount - completedCount],
      ];
  return (
    <View style={s.hero}>
      <View style={ui.row}>
        <ProgressRing
          value={completionRate}
          size={94}
          label={completionRate === null ? '暂无到期行动' : '完成率 ' + pct(completionRate)}
        />
        <View style={{ flex: 1, gap: 5 }}>
          <Text style={s.kicker}>到期行动完成率</Text>
          <Text style={s.title}>
            {dueCount ? '完成 ' + completedCount + ' / ' + dueCount + ' 项' : '暂无到期行动'}
          </Text>
          <Text style={s.light}>
            {delta === null
              ? '已记录 ' + stats.validRecordCount + ' 项行动'
              : delta === 0
                ? '与上周持平'
                : (delta > 0 ? '↑ 高于' : '↓ 低于') + '上周 ' + Math.abs(delta) + ' 个百分点'}
          </Text>
        </View>
      </View>
      {dueCount > 0 && (
        <View style={s.counts}>
          {metrics.map(([label, n]) => (
            <View key={label} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
              <Text style={s.title}>{n}</Text>
              <Text style={s.light}>{label}</Text>
            </View>
          ))}
        </View>
      )}
      <Text style={s.light}>只统计已到期的行动，提前完成会在到期后计入。</Text>
    </View>
  );
}
function Summary({ stats }: { stats: WeekStats }) {
  const d = stats.breakdown!;
  const daysDone = d.daily.filter((v) => v.completed > 0).length;
  return (
    <View style={ui.row}>
      {(
        [
          ['flame', '周内最长连续完成', d.longestStreak, '#FFEDCC', '#985220'],
          ['calendar', '有完成记录的天数', daysDone, '#DFE9FF', '#3C5394'],
        ] as const
      ).map(([icon, title, n, bg, ink]) => (
        <View key={title} style={[s.tile, { backgroundColor: bg }]}>
          <View style={ui.row}>
            <Ionicons name={icon} size={22} color={ink} />
            <Text style={[s.title, { color: ink }]}>{n} 天</Text>
          </View>
          <Text style={s.small}>{title}</Text>
        </View>
      ))}
    </View>
  );
}

function ScheduleEvidence({ data }: { data: Detail }) {
  const eligible = data.periods
    .filter((p) => p.due >= 3)
    .sort((a, b) => b.completed / b.due - a.completed / a.due);
  const best = eligible[0],
    last = eligible[eligible.length - 1];
  const different = eligible.length > 1 && best.completed / best.due > last.completed / last.due;
  return (
    <Card title="哪个时段更容易完成？">
      {data.periods.map((p, i) => (
        <Bar
          key={p.period}
          title={p.period + '  ' + ['00–12 时', '12–18 时', '18–24 时'][i]}
          value={p.due ? p.completed + '/' + p.due + '  ·  ' + pct(p.completed / p.due) : '暂无到期行动'}
          ratio={p.due ? p.completed / p.due : 0}
        />
      ))}
      <Text style={ui.copy}>
        {different
          ? '本周' + best.period + '的完成率高于' + last.period + '。可以回想一下，不同时段的安排有什么差别。'
          : eligible.length < 2
            ? '至少两个时段各有 3 项到期行动后，再比较时段差异。'
            : '目前各时段的完成率相同。'}
      </Text>
    </Card>
  );
}
export function AnalysisEvidence({ stats }: { stats: WeekStats }) {
  const d = stats.breakdown;
  if (!d || !stats.dueCount) return null;
  const eligible = d.actions
    .filter((a) => a.due >= 3)
    .sort((a, b) => b.completed / b.due - a.completed / a.due);
  const best = eligible[0],
    last = eligible[eligible.length - 1];
  return (
    <>
      <ScheduleEvidence data={d} />
      {best && (
        <Card title="行动观察">
          <Text style={ui.copy}>
            「{best.title}」到期 {best.due} 次，完成 {best.completed} 次。
          </Text>
          {last.completed / last.due < best.completed / best.due && (
            <Text style={ui.copy}>
              「{last.title}」有 {last.due - last.completed} 次没完成。下次遇到困难，可以先检查时间是否合适。
            </Text>
          )}
        </Card>
      )}
    </>
  );
}

export function WeekChart({
  stats,
  previous,
  wide,
}: {
  stats: WeekStats;
  previous?: WeekStats;
  wide: boolean;
}) {
  const d = stats.breakdown;
  const total = stats.reasonCounts.reduce((sum, r) => sum + r.count, 0);
  const actions = d ? [...d.actions].sort((a, b) => b.completed / b.due - a.completed / a.due) : [];
  const active = d && d.daily.filter((day) => day.completed > 0).length;
  return (
    <View style={{ gap: 16, flexDirection: wide ? 'row' : 'column' }}>
      <View style={[s.column, wide && { flex: 1 }]}>
        <Hero stats={stats} previous={previous} />
        {d && stats.dueCount > 0 && <Summary stats={stats} />}
        {d && <CalendarBars data={d} />}
      </View>
      {(actions.length > 0 || total > 0) && (
        <View style={[s.column, wide && { flex: 1 }]}>
          {active !== undefined && stats.dueCount > 0 && (
            <View style={s.note}>
              <Ionicons name="leaf" size={21} color={colors.primary} />
              <Text style={[ui.copy, { flex: 1, color: colors.primary }]}>
                {stats.completedCount === stats.dueCount
                  ? '所有到期行动都完成了，保持这个节奏就好。'
                  : active > 0
                    ? '这周有 ' +
                      active +
                      ' 天完成了行动。' +
                      (d!.longestStreak > 1
                        ? '最长坚持了 ' + d!.longestStreak + ' 天。'
                        : '可以先从最容易坚持的一项开始。')
                    : '暂时没有完成的到期行动。先挑一件容易开始的小事。'}
              </Text>
            </View>
          )}
          {actions.length > 0 && (
            <Card title="各项行动完成率">
              {actions.map((a) => (
                <Bar
                  key={a.actionId}
                  title={a.title}
                  value={a.completed + '/' + a.due + '  ·  ' + pct(a.completed / a.due)}
                  ratio={a.completed / a.due}
                />
              ))}
            </Card>
          )}
          {total > 0 && (
            <Card title="跳过原因">
              {[...stats.reasonCounts]
                .sort((a, b) => b.count - a.count)
                .map((r) => (
                  <Bar
                    key={r.reasonCode}
                    title={reasonCodeLabels[r.reasonCode] ?? '未说明'}
                    value={r.count + ' 次'}
                    ratio={r.count / total}
                    color="#D89336"
                  />
                ))}
              <Text style={s.small}>按已填写的原因统计，包含提前记录的跳过。</Text>
            </Card>
          )}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  column: { gap: 14, minWidth: 0 },
  note: { flexDirection: 'row', gap: 12, padding: 16, backgroundColor: colors.mint, borderRadius: 18 },
  tile: { flex: 1, padding: 14, borderRadius: 17, gap: 7 },
  arrow: {
    height: 48,
    width: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  label: { fontSize: 13, fontWeight: '700', color: colors.primary },
  strong: { fontSize: 15, fontWeight: '700', color: colors.text },
  small: { fontSize: 13, lineHeight: 19, color: colors.muted },
  kicker: { color: colors.lime, fontWeight: '600', fontSize: 15 },
  light: { fontSize: 13, lineHeight: 20, color: '#E2F3E9' },
  hero: { borderRadius: 24, padding: 19, gap: 14, backgroundColor: colors.primary },
  title: { fontWeight: '800', color: '#FFF', fontSize: 20 },
  counts: { flexDirection: 'row', borderTopWidth: 1, borderColor: '#46816F', paddingTop: 13 },
  track: { height: 8, borderRadius: 5, backgroundColor: '#E8EEE9' },
});
const styles = StyleSheet.create({
  steps: { flexDirection: 'row', backgroundColor: colors.mint, padding: 4, borderRadius: 20 },
  step: {
    flex: 1,
    flexDirection: 'row',
    gap: 3,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  current: { backgroundColor: colors.primary, borderRadius: 16 },
});
