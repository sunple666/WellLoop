import { useState } from 'react';
import { Text, View, Pressable } from 'react-native';
import type { DecisionReason, ReviewInsights, ImpactPeriod } from '@wellloop/contracts/types';
import { colors, ui } from '../../components/ui';
import { OtherReason, useOtherReason } from '../../components/OtherReason';
import { Card, Button, ChoiceGroup } from './components/ui';
import { DecisionReasons } from './AdjustmentPicker';
import { reasonCodeLabels } from './viewmodels';
import { editFeedback } from './api';

function rate(p: ImpactPeriod) {
  return p.due ? Math.round((p.completed / p.due) * 1000) / 10 + '%' : '无到期行动';
}
const short = (date: string) => date.slice(5).replace('-', '/');
function Row({ title, a, b }: { title: string; a: string; b: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Text style={[ui.copy, { flex: 1 }]}>{title}</Text>
      {[a, b].map((value, i) => (
        <Text
          key={i}
          style={{
            flex: 1.1,
            fontWeight: '600',
            textAlign: 'center',
            color: i ? colors.accent : colors.text,
          }}
        >
          {value}
        </Text>
      ))}
    </View>
  );
}
export function Outcome({ impact }: { impact: ReviewInsights['impact'] }) {
  const [expanded, toggle] = useState(false);
  if (!impact)
    return (
      <Card title="调整效果">
        <Text style={ui.copy}>应用新方案后，这里会比较调整前后的完成率、跳过次数和有完成记录的天数。</Text>
      </Card>
    );
  const { date, changes, before: a, after: b, days, availableBefore } = impact;
  const delta = a?.due && b?.due ? Math.round((b.completed / b.due - a.completed / a.due) * 1000) / 10 : null;
  return (
    <Card title="上次调整的效果">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => toggle(!expanded)}
      >
        <Text style={{ color: colors.accent, fontWeight: '600' }}>
          {date} · {changes.length} 项变化　{expanded ? '收起 ↑' : '查看详情 ↓'}
        </Text>
      </Pressable>
      {expanded &&
        changes.map((item, i) => (
          <Text key={i} style={ui.copy}>
            {item.field}　{item.before} → {item.after}
          </Text>
        ))}
      {a && b ? (
        <>
          <View style={{ backgroundColor: colors.mint, padding: 14, borderRadius: 12, gap: 6 }}>
            <Text style={ui.section}>
              {delta === null
                ? '有一段时间没有到期行动'
                : delta === 0
                  ? '完成率持平'
                  : '完成率' + (delta > 0 ? '上升 ' : '下降 ') + Math.abs(delta) + ' 个百分点'}
            </Text>
            <Text style={ui.copy}>
              前后各 {days} 天，排除调整当天。
              {days < availableBefore ? '将继续观察至各 ' + availableBefore + ' 天。' : ''}
              变化也可能受其他因素影响。
            </Text>
          </View>
          <Row title="观察区间" a="调整前" b="调整后" />
          <Row title="日期" a={short(a.start) + '–' + short(a.end)} b={short(b.start) + '–' + short(b.end)} />
          <Row title="完成率" a={rate(a)} b={rate(b)} />
          <Row title="完成 / 到期" a={a.completed + ' / ' + a.due} b={b.completed + ' / ' + b.due} />
          <Row title="跳过" a={a.skipped + ' 次'} b={b.skipped + ' 次'} />
          <Row title="有完成记录" a={a.activeDays + ' 天'} b={b.activeDays + ' 天'} />
        </>
      ) : (
        <Text style={ui.copy}>
          {availableBefore
            ? '正在观察。调整次日结束后开始对比，前后各取最多 ' + availableBefore + ' 个完整自然日。'
            : '上个版本未覆盖一个完整自然日，本次没有可比较的基线。'}
        </Text>
      )}
    </Card>
  );
}
type Item = ReviewInsights['feedback'][number];
const scene = {
  skip: '跳过行动',
  reject: '拒绝方案',
  keep: '保持计划',
  confirm: '确认原因',
  correction: '纠正原因',
  followup: '跟进提醒',
};
function Edit({
  item,
  onSaved,
  cancel,
}: {
  item: Item;
  onSaved: (data: ReviewInsights) => void;
  cancel: () => void;
}) {
  const [reason, choose] = useState<DecisionReason | null>(null);
  const [remove, setRemove] = useState(false);
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState('');
  const other = useOtherReason();
  async function save() {
    setPending(true);
    setIssue('');
    try {
      const data = await editFeedback(
        item.id,
        remove
          ? { action: 'remove' }
          : { action: 'correct', reasonCode: reason, ...(reason === 'other' ? other.detail : {}) },
      );
      onSaved(data);
    } catch (e) {
      setIssue(e instanceof Error ? e.message : '保存失败');
      setPending(false);
    }
  }
  return (
    <View style={{ gap: 10 }}>
      {remove ? (
        <Text style={ui.copy}>从个性化反馈中移除这一条？原始打卡和计划决定仍会保留。</Text>
      ) : (
        <>
          {['keep', 'followup', 'reject'].includes(item.source) ? (
            <DecisionReasons
              mode={item.source === 'reject' ? 'reject' : 'keep'}
              value={reason}
              onChange={choose}
              disabled={pending}
            />
          ) : (
            <ChoiceGroup<DecisionReason>
              compact
              label="更正用于推荐的原因"
              value={reason}
              onChange={choose}
              disabled={pending}
              options={Object.entries(reasonCodeLabels).map(([value, label]) => ({
                value: value as DecisionReason,
                label,
              }))}
            />
          )}
          {reason === 'other' && <OtherReason state={other} disabled={pending} />}
          <Button
            label="移除这条反馈"
            variant="secondary"
            disabled={pending}
            onPress={() => setRemove(true)}
          />
        </>
      )}
      {!!issue && <Text style={{ color: colors.danger }}>{issue}</Text>}
      <Button
        label={remove ? '确认移除' : '保存更正'}
        loading={pending}
        disabled={!remove && (!reason || (reason === 'other' && !other.valid))}
        onPress={save}
      />
      <Button label="取消" variant="secondary" disabled={pending} onPress={cancel} />
    </View>
  );
}
export function FeedbackList({ items, onSaved }: { items: Item[]; onSaved: (data: ReviewInsights) => void }) {
  const [limit, setLimit] = useState(3);
  const [editing, setEditing] = useState<Item['id']>();
  const [saved, setSaved] = useState(false);
  return (
    <Card title="用于推荐的反馈">
      <Text style={ui.copy}>
        当前目标近 28 天共 {items.length} 条。更正或移除只影响后续分析和推荐，原始打卡统计保留。
      </Text>
      {saved && (
        <Text style={{ color: colors.accent }}>反馈已更新。下次打开原因分析或调整方案时会重新生成。</Text>
      )}
      {items.slice(0, limit).map((item) => (
        <View key={item.id} style={{ borderTopWidth: 1, borderColor: '#E0E9E4', paddingTop: 10, gap: 10 }}>
          <View style={ui.row}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={ui.copy}>
                {short(item.date)} · {scene[item.source]}
              </Text>
              <Text style={{ fontWeight: '700', color: colors.text, fontSize: 16 }}>{item.category}</Text>
            </View>
            {editing === undefined && (
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => {
                  setEditing(item.id);
                  setSaved(false);
                }}
              >
                <Text style={{ color: colors.accent, fontWeight: '600', padding: 8 }}>管理</Text>
              </Pressable>
            )}
          </View>
          {editing === item.id && (
            <Edit
              item={item}
              cancel={() => setEditing(undefined)}
              onSaved={(data) => {
                setSaved(true);
                setEditing(undefined);
                onSaved(data);
              }}
            />
          )}
        </View>
      ))}
      {limit < items.length && (
        <Button label="查看更多反馈" variant="secondary" onPress={() => setLimit((n) => n + 8)} />
      )}
    </Card>
  );
}
