import { TimeField } from './components/TimeField';
import { OtherReason, useOtherReason } from '../../components/OtherReason';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
  keepReasons,
  rejectReasons,
  type DecisionReason,
  type ReasonDetail,
} from '@wellloop/contracts/types';
import { colors, ui } from '../../components/ui';
import { Button, Card, ChoiceGroup } from './components/ui';
import { previewAdjustment } from './api';
import { type AdjustmentOptionView as Option } from './viewmodels';

export function DecisionReasons({
  mode,
  base,
  proposed,
  value,
  onChange,
  disabled,
}: {
  mode: 'keep' | 'reject';
  base?: Option['templates'];
  proposed?: Option['templates'];
  value: DecisionReason | null;
  onChange: (reason: DecisionReason) => void;
  disabled: boolean;
}) {
  const labels = mode === 'keep' ? keepReasons : rejectReasons;
  const options = Object.entries(labels)
    .filter(([code]) => {
      if (!base || !proposed) return true;
      if (code === 'keep_frequency') return weeklyCount(base) !== weeklyCount(proposed);
      if (code === 'time_conflict') {
        return proposed.some((next) => {
          const current = base.find((item) => item.actionId === next.actionId);
          return (
            !current ||
            current.startTime !== next.startTime ||
            next.weekdays.some((day) => !current.weekdays.includes(day))
          );
        });
      }
      return true;
    })
    .map(([code, label]) => ({ value: code as DecisionReason, label }));
  return (
    <ChoiceGroup<DecisionReason>
      compact
      label={mode === 'keep' ? '为什么想保持原计划？' : '这个方案哪里不合适？'}
      value={value}
      disabled={disabled}
      options={options}
      onChange={onChange}
    />
  );
}

function weeklyCount(templates: NonNullable<Option['templates']>) {
  return templates.reduce((n, t) => n + t.weekdays.length, 0);
}

function workload(templates: NonNullable<Option['templates']>) {
  const count = weeklyCount(templates);
  const minutes = templates.reduce((n, t) => n + t.weekdays.length * t.durationMinutes, 0);
  return '每周 ' + count + ' 次 · 共 ' + minutes + ' 分钟';
}

export function AdjustmentPicker({
  base,
  options,
  busy,
  error,
  decide,
}: {
  base?: Option['templates'];
  options: Option[];
  busy: boolean;
  error: string;
  decide: (
    decision: 'accept' | 'modify' | 'keep' | 'reject',
    option: Option,
    reason: DecisionReason | null,
    detail?: ReasonDetail,
  ) => void;
}) {
  const [choice, choose] = useState<Option | null>(null);
  const [mode, setMode] = useState<'choose' | 'edit' | 'confirm' | 'keep' | 'reject'>('choose');
  const other = useOtherReason();
  const [reason, setReason] = useState<DecisionReason | null>(null);
  const [edits, setEdits] = useState<NonNullable<Option['templates']>>([]);
  const [preview, setPreview] = useState<Option | null>(null);
  const [checking, setChecking] = useState(false);
  const [issue, setIssue] = useState('');
  const shown = preview ?? choice;
  const locked = busy || checking;
  async function check() {
    if (!choice) return;
    setChecking(true);
    setIssue('');
    try {
      const result = await previewAdjustment(choice.id, edits);
      setPreview(result);
      setMode('confirm');
    } catch (e) {
      setIssue(e instanceof Error ? e.message : '校验失败，请检查时间。');
    } finally {
      setChecking(false);
    }
  }

  return (
    <>
      {mode !== 'keep' && mode !== 'reject' && (
        <View style={{ backgroundColor: '#FFF0D6', padding: 16, borderRadius: 14, gap: 6 }}>
          <View style={ui.row}>
            <Ionicons name="time-outline" size={22} color={colors.warning} />
            <Text style={{ flex: 1, color: colors.warning, fontWeight: '700', fontSize: 16 }}>
              24 小时内只能修改一次计划
            </Text>
          </View>
          <Text style={ui.copy}>从确认调整时开始计算。期间可以撤销本次调整，预览和修改草稿不占次数。</Text>
        </View>
      )}
      {mode === 'choose' && (
        <>
          <Text style={ui.section}>哪种安排更适合你？</Text>
          <Text style={ui.copy}>
            {base && '当前计划 · ' + workload(base) + '。'}点选方案查看变化，确认前不会修改计划。
          </Text>
          {options.map((option) => {
            const active = option.id === choice?.id;
            return (
              <Pressable
                key={option.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                disabled={locked}
                onPress={() => {
                  choose(option);
                  setPreview(null);
                  setIssue('');
                }}
                style={[ui.card, active && { borderColor: colors.accent, backgroundColor: colors.mint }]}
              >
                <View style={ui.row}>
                  <Ionicons
                    name={active ? 'radio-button-on' : 'radio-button-off'}
                    size={22}
                    color={colors.primary}
                  />
                  <Text style={[ui.section, { flex: 1 }]}>{option.title}</Text>
                </View>
                {option.templates && (
                  <Text style={{ color: colors.accent, fontWeight: '700' }}>
                    {workload(option.templates)}
                  </Text>
                )}
                <View style={{ backgroundColor: '#F2F7F4', padding: 12, borderRadius: 12, gap: 5 }}>
                  <Text style={{ color: colors.accent, fontWeight: '700' }}>
                    推荐依据
                    {option.source === 'agent'
                      ? ' · AI 分析'
                      : option.source === 'rule_template'
                        ? ' · 规则分析'
                        : ''}
                  </Text>
                  <Text style={ui.copy}>{option.rationale}</Text>
                </View>
                {!option.valid && (
                  <Text style={{ color: colors.danger }}>{option.invalidReason ?? '此安排暂不可用'}</Text>
                )}
              </Pressable>
            );
          })}
        </>
      )}
      {mode === 'edit' && (
        <Card title="调整行动时间">
          <Text style={ui.copy}>点击时间选择新的开始时刻。时长按行动库固定，校验后还需确认才会生效。</Text>
          {edits.map((t, i) => (
            <View key={t.actionId} style={ui.row}>
              <Text style={[ui.copy, { flex: 1 }]}>
                {t.title} · {t.durationMinutes} 分钟
              </Text>
              <TimeField
                label={t.title + '开始时间'}
                value={t.startTime}
                disabled={checking}
                onChange={(startTime) => {
                  setIssue('');
                  setEdits(edits.map((v, index) => (index === i ? { ...v, startTime } : v)));
                }}
              />
            </View>
          ))}
          {!!issue && (
            <Text accessibilityRole="alert" style={{ color: colors.danger }}>
              {issue}
            </Text>
          )}
          <Button
            label="校验并预览"
            loading={checking}
            onPress={check}
            disabled={!edits.some((v, i) => v.startTime !== choice?.templates?.[i]?.startTime)}
          />
          <Button label="取消修改" variant="secondary" disabled={locked} onPress={() => setMode('choose')} />
        </Card>
      )}
      {shown && (mode === 'choose' || mode === 'confirm') && shown.valid && (
        <Card title={mode === 'confirm' ? '确认应用「' + shown.title + '」？' : '调整前后'}>
          {base && shown.templates && (
            <Text style={ui.copy}>
              {workload(base)} → {workload(shown.templates)}
            </Text>
          )}
          {shown.changes.map((change, i) => (
            <View key={i} style={{ gap: 4 }}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>{change.field}</Text>
              <Text style={ui.copy}>
                {change.before} → {change.after}
              </Text>
            </View>
          ))}
          {shown.risks.map((risk, i) => (
            <Text key={i} style={{ color: colors.warning, lineHeight: 21 }}>
              {risk}
            </Text>
          ))}
          {mode === 'confirm' && <Text style={ui.copy}>确认后立即生效，接下来 24 小时内无法再次修改。</Text>}
          {!!error && (
            <Text accessibilityRole="alert" style={{ color: colors.danger }}>
              {error}
            </Text>
          )}
          <Button
            label={mode === 'confirm' ? '确认调整' : '预览并继续'}
            loading={busy}
            onPress={() =>
              mode === 'confirm' ? decide(preview ? 'modify' : 'accept', shown, null) : setMode('confirm')
            }
          />
          {!!shown.templates && (
            <Button
              label="修改时间"
              variant="secondary"
              disabled={locked}
              onPress={() => {
                setEdits(shown.templates!);
                setIssue('');
                setMode('edit');
              }}
            />
          )}
          {mode === 'confirm' && (
            <Button
              label="返回比较"
              variant="secondary"
              disabled={locked}
              onPress={() => {
                setPreview(null);
                setMode('choose');
              }}
            />
          )}
        </Card>
      )}
      {mode === 'choose' && (
        <View style={ui.row}>
          <View style={{ flex: 1 }}>
            <Button
              label="保持原计划"
              variant="secondary"
              disabled={locked}
              onPress={() => {
                setReason(null);
                other.reset();
                setMode('keep');
              }}
            />
          </View>
          {choice && (
            <View style={{ flex: 1 }}>
              <Button
                label="拒绝此方案"
                variant="secondary"
                disabled={locked}
                onPress={() => {
                  setReason(null);
                  other.reset();
                  setMode('reject');
                }}
              />
            </View>
          )}
        </View>
      )}
      {(mode === 'keep' || mode === 'reject') && (
        <Card title={mode === 'keep' ? '这次保持原计划' : '拒绝「' + choice?.title + '」'}>
          <DecisionReasons
            mode={mode}
            base={base}
            proposed={choice?.templates}
            value={reason}
            onChange={setReason}
            disabled={locked}
          />
          {reason === 'other' && <OtherReason state={other} disabled={locked} />}
          {!!error && <Text style={{ color: colors.danger }}>{error}</Text>}
          <Button
            label={mode === 'keep' ? '确认保持' : '确认拒绝'}
            disabled={!reason || (reason === 'other' && !other.valid)}
            loading={busy}
            onPress={() =>
              decide(mode, choice ?? options[0], reason, reason === 'other' ? other.detail : undefined)
            }
          />
          <Button label="返回比较" variant="secondary" disabled={locked} onPress={() => setMode('choose')} />
        </Card>
      )}
    </>
  );
}
