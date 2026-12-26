/**
 * B2 初始草案与确认（任务 B02）。
 * - 展示行动、时长、时段、来源版本、理由与输出来源；确认前标记“未生效”。
 * - 生成 / 关闭 / 返回均不自动确认；重复点击沿用同一 requestId。
 * - 失败保留草案；结果未知（网络失败/超时）按 requestId 查询，不自行判定失败后重建请求。
 */
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { ui, colors } from '../../components/ui';
import { useRouter } from 'expo-router';
import type { Draft, Plan } from '@wellloop/contracts/types';
import {
  confirmPlan,
  fetchPlanRequest,
  generateInitialPlan,
  isDemoMode,
  ApiError,
} from '../../features/b/api';
import {
  Button,
  Card,
  Screen,
  SourceLine,
  StateLine,
  statusIcon,
} from '../../features/b/components/ui';
import { draftBlock, minutesLabel } from '../../features/b/rules';
import { outputSourceLabels } from '../../features/b/viewmodels';

import { randomUUID } from 'expo-crypto';
import { useToday } from '../../features/today/TodayProvider';
const WEEKDAY_LABELS = ['', '一', '二', '三', '四', '五', '六', '日'];

export default function DraftScreen() {
  const router = useRouter();
  const { store } = useToday();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [generating, setGenerating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmedPlan, setConfirmedPlan] = useState<Plan | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const started = useRef(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [querying, setQuerying] = useState(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void handleGenerate();
  }, []);

  function accept(plan: Plan) {
    setConfirmedPlan(plan);
    if (!isDemoMode()) void store.sync(true);
  }

  async function handleGenerate() {
    setGenerating(true);
    setExpanded(null);
    setError(null);
    setNotice(null);
    try {
      const generated = await generateInitialPlan();
      setDraft(generated);
      setRequestId(null);

    } catch (e) {
      setError(e instanceof Error ? e.message : '生成失败');
    } finally {
      setGenerating(false);
    }
  }

  const blocked = draft && draftBlock(draft.status, draft.source, draft.templates.map(t => t.actionId));

  async function handleConfirm() {
    if (!draft || blocked || confirming || confirmedPlan || generating || querying) return;
    const id = requestId ?? randomUUID();
    setRequestId(id);
    setConfirming(true);
    setError(null);
    setNotice(null);
    try {
      const plan = await confirmPlan({
        draftId: draft.id,
        requestId: id,
        dataGeneration: draft.dataGeneration,
      });
      accept(plan);


    } catch (e) {
      if (e instanceof ApiError && ['DRAFT_STALE', 'DRAFT_EXPIRED'].includes(e.code)) {
        setDraft(null);
        setRequestId(null);
        setError('计划已过期或设置有变化，请重新生成。');
      } else if (e instanceof ApiError && e.code === 'IDEMPOTENCY_CONFLICT') {
        setError('这份计划的确认信息不一致，请重新生成。');
      } else if (e instanceof ApiError && (e.code === 'NETWORK_ERROR' || e.code === 'INVALID_RESPONSE' || (e.status ?? 0) >= 500)) {
        setNotice('正在核对上次提交的结果…');
        try {
          const plan = await fetchPlanRequest(id);
          if (plan) {
            accept(plan);

          } else {
            setNotice('暂未查到提交结果，请稍后再次查询。');
          }
        } catch (queryError) {
          setError(queryError instanceof Error ? queryError.message : '结果查询失败');
        }
      } else {
        setError(e instanceof Error ? e.message : '确认失败，草案已保留');
      }
    } finally {
      setConfirming(false);
    }
  }

  async function handleQueryResult() {
    setError(null);
    if (!requestId) {
      setNotice('当前没有可查询的请求编号');
      return;
    }
    try {
      setQuerying(true);
      const plan = await fetchPlanRequest(requestId);
      if (plan) {
        accept(plan);

      } else {
        setNotice('暂未查到结果，请稍后再次查询。');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '查询失败');
    } finally {
      setQuerying(false);
    }
  }

  if (confirmedPlan) {
    return <Screen title="计划已生效" demo={isDemoMode()}>
      <Card title="准备好开始了">
        <Text style={ui.copy}>已按你选择的时间安排 {confirmedPlan.templates.length} 项行动。今天的行动会显示在今日页；如果今天的时段已经过去，将从下一个匹配日期开始。</Text>
        <Button label="查看今日行动" onPress={() => router.dismissTo('/')} />
      </Card>
    </Screen>;
  }
  const busy = confirming || querying || generating;
  return (
    <Screen title="看看你的安排" subtitle="第 2 步，共 2 步 · 确认计划" demo={isDemoMode()} loading={generating}>
      {draft && <>
        <View style={{ gap: 10, backgroundColor: colors.primary, padding: 20, borderRadius: 20 }}>
          <Text style={{ color: colors.lime, fontSize: 15, fontWeight: '700' }}>尚未生效 · {outputSourceLabels[draft.source]}</Text>
          <Text style={{ fontSize: 23, color: '#FFF', fontWeight: '800' }}>{draft.templates.length} 项行动 · 合计 {draft.templates.reduce((n,item) => n + item.durationMinutes,0)} 分钟</Text>
          <Text style={{ color: '#F2FBED', lineHeight: 21 }}>请在 {new Date(draft.expiresAt).toLocaleTimeString('zh-CN', {hour: '2-digit',minute: '2-digit',hour12: false})} 前确认（本机时间）。关闭不会启用计划或提醒。</Text>
        </View>
        {draft.templates.map(template => {
          const open = expanded === template.actionId;
          const days = template.weekdays.length === 7 ? '每天' : '周' + template.weekdays.map(day => WEEKDAY_LABELS[day]).join('、');
          return <Card key={template.actionId}>
            <View style={ui.row}>
              <Text style={{ fontSize: 17, fontWeight: '700', color: colors.primary }}>{template.startTime}</Text>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={ui.section}>{template.title}</Text>
                <Text style={ui.copy}>{days} · {minutesLabel(template.durationMinutes)}</Text>
              </View>
            </View>
            {open && <>
              <Text style={ui.copy}>{template.rationale}</Text>
              <SourceLine title={template.source.title} version={template.actionVersion} reviewedAt={template.reviewedAt} url={template.source.url} />
            </>}
            <Button label={open ? '收起说明' : '查看理由与来源'} variant="secondary" onPress={() => setExpanded(open ? null : template.actionId)} />
          </Card>;
        })}
      </>}
      {notice && !error && <StateLine tone="info" icon={statusIcon.info} text={notice} />}
      {error && <StateLine tone="error" icon="!" text={error} />}
      {blocked && <StateLine tone="warning" icon="!" text={blocked} />}
      {draft && !blocked && <Button label="确认并生效" loading={confirming} disabled={busy} onPress={handleConfirm} />}
      {requestId && <Button label="查询确认结果" variant="secondary" loading={querying} disabled={busy} onPress={handleQueryResult} />}
      {(error || blocked) && (!requestId || !notice) && <Button label="重新生成草案" variant="secondary" disabled={busy} onPress={handleGenerate} />}
      <Button label="返回修改设置" variant="secondary" disabled={busy}
        onPress={() => router.dismissTo('/settings')} />
    </Screen>
  );
}
