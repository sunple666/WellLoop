/**
 * B2 初始草案与确认（任务 B02）。
 * - 展示行动、时长、时段、来源版本、理由与输出来源；确认前标记“未生效”。
 * - 生成 / 关闭 / 返回均不自动确认；重复点击沿用同一 requestId。
 * - 失败保留草案；结果未知（网络失败/超时）按 requestId 查询，不自行判定失败后重建请求。
 */
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import type { Draft, Plan } from '@wellloop/contracts/types';
import {
  confirmPlan,
  fetchDraft,
  fetchPlanRequest,
  generateInitialPlan,
  getOrCreateRequestId,
  isDemoMode,
  clearRequestId,
  ApiError,
} from '../features/b/api';
import {
  Button,
  Card,
  KeyValue,
  Screen,
  SectionTitle,
  SourceLine,
  StateLine,
  statusIcon,
} from '../features/b/components/ui';
import { minutesLabel } from '../features/b/rules';
import { outputSourceLabels } from '../features/b/viewmodels';

const REQUEST_SCOPE = 'initial-plan';
const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

export default function DraftScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [generating, setGenerating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmedPlan, setConfirmedPlan] = useState<Plan | null>(null);
  const requestId = useRef<string | null>(null);
  const dismissed = useRef(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const existing = await fetchDraft('current');
        if (active) setDraft(existing);
      } catch (e) {
        // 无现成草案时由用户显式触发生成，不在这里自动确认。
        if (active && !(e instanceof ApiError && e.code === 'NOT_FOUND')) {
          setError(e instanceof Error ? e.message : '草案查询失败');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    setNotice(null);
    try {
      const generated = await generateInitialPlan();
      setDraft(generated);
      requestId.current = null;
      setNotice('草案已生成，尚未生效；请确认后才成为活动计划');
    } catch (e) {
      setError(e instanceof Error ? e.message : '生成失败');
    } finally {
      setGenerating(false);
    }
  }

  async function handleConfirm() {
    if (!draft || dismissed.current) return;
    const id = getOrCreateRequestId(REQUEST_SCOPE);
    requestId.current = id;
    setConfirming(true);
    setError(null);
    setNotice(null);
    try {
      const plan = await confirmPlan({
        draftId: draft.id,
        requestId: id,
        dataGeneration: draft.dataGeneration,
      });
      setConfirmedPlan(plan);
      setNotice(`计划已确认并生效，版本 v${plan.version}；可返回今日查看实例`);
      clearRequestId(REQUEST_SCOPE);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DRAFT_STALE') {
        setError('草案已过时（设置、证据或内容发生变化），请重新生成并确认，不能覆盖新计划');
      } else if (e instanceof ApiError && e.code === 'IDEMPOTENCY_CONFLICT') {
        setError('同一请求编号对应不同载荷，已拒绝；请重新生成草案');
      } else if (e instanceof ApiError && e.code === 'NETWORK_ERROR') {
        setNotice('结果未知：正在按 requestId 查询原提交结果，不会重复提交');
        try {
          const plan = await fetchPlanRequest(id);
          if (plan) {
            setConfirmedPlan(plan);
            setNotice(`已按 requestId 查询到原结果，计划版本 v${plan.version}`);
          } else {
            setNotice('暂未查到结果，请稍后重试查询；旧请求是否仍在服务端处理未知');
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
    if (!requestId.current) {
      setNotice('当前没有可查询的请求编号');
      return;
    }
    try {
      const plan = await fetchPlanRequest(requestId.current);
      if (plan) {
        setConfirmedPlan(plan);
        setNotice(`已查到原结果：计划版本 v${plan.version}`);
      } else {
        setNotice('结果未找到；这不代表旧网络请求已停止，重发请沿用同一编号和载荷');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '查询失败');
    }
  }

  function handleDismiss() {
    // 关闭 / 返回不改变草案状态，也不提交确认。
    dismissed.current = true;
    router.back();
  }

  return (
    <Screen
      title="初始计划草案"
      subtitle="确认前计划不生效，也不会按草案发送提醒。"
      demo={isDemoMode()}
      loading={loading}
      error={error}
      onRetry={() => {
        setError(null);
        setLoading(true);
        void fetchDraft('current')
          .then(setDraft)
          .catch((e: Error) => setError(e.message))
          .finally(() => setLoading(false));
      }}
    >
      {!draft ? (
        <Card title="尚未生成草案">
          <StateLine tone="info" icon={statusIcon.empty} text="完成目标与偏好后，可生成 3–7 个审核行动草案。" />
          <Button label="生成初始草案" onPress={handleGenerate} loading={generating} />
        </Card>
      ) : (
        <>
          <StateLine
            tone="warning"
            icon={statusIcon.pending}
            text="未生效：本页为草案，只有确认成功后才成为活动计划"
          />
          <Card title="草案概要">
            <KeyValue label="输出来源" value={outputSourceLabels[draft.source] ?? draft.source} />
            <KeyValue label="状态" value={draft.status} />
            <KeyValue label="基于计划版本" value={`v${draft.basePlanVersion}`} />
            <KeyValue label="目标修订" value={`v${draft.goalRevision}`} />
            <KeyValue label="偏好修订" value={`v${draft.preferencesRevision}`} />
            <KeyValue label="证据修订" value={`v${draft.evidenceRevision}`} />
            <KeyValue label="数据代次" value={String(draft.dataGeneration)} />
            <KeyValue label="草案有效期至" value={draft.expiresAt} />
          </Card>

          <SectionTitle>行动安排（{draft.templates.length} 项）</SectionTitle>
          {draft.templates.map((template, index) => (
            <Card key={`${template.actionId}-${index}`} title={`${index + 1}. ${template.title}`}>
              <KeyValue label="预计时长" value={minutesLabel(template.durationMinutes)} />
              <KeyValue
                label="时段"
                value={`周${template.weekdays.map((day) => WEEKDAY_LABELS[day] ?? String(day)).join('、')} ${template.startTime}`}
              />
              <KeyValue label="选择理由" value={template.rationale} />
              <SourceLine
                title={template.source.title}
                version={template.actionVersion}
                reviewedAt={template.reviewedAt}
                url={template.source.url}
              />
            </Card>
          ))}

          {confirmedPlan ? (
            <StateLine
              tone="success"
              icon={statusIcon.success}
              text={`已生效：计划版本 v${confirmedPlan.version}；建议返回今日查看实例并刷新通知`}
            />
          ) : null}
          {notice ? <StateLine tone="info" icon={statusIcon.processing} text={notice} /> : null}

          <Button
            label={confirming ? '提交确认中…' : '确认并生效'}
            onPress={handleConfirm}
            loading={confirming}
            accessibilityHint="使用同一请求编号提交；提交期间不会重复创建请求"
          />
          <Button label="按 requestId 查询结果" variant="secondary" onPress={handleQueryResult} />
          <Button label="关闭（不确认）" variant="secondary" onPress={handleDismiss} />
        </>
      )}
    </Screen>
  );
}
