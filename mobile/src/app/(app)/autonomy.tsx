/**
 * B4/B5 自主权设置（任务 B05）。
 * - 默认保守；单项开关只能在所属级别上限内收窄，不能靠页面确认绕过服务端授权检查。
 * - 目标、每周实例数、每天总负担、提醒上限等实质变化必须走确认流程，不在本页静默改动。
 */
import { useEffect, useState } from 'react';
import type { AutonomyLevel } from '@wellloop/contracts/types';
import { fetchAutonomy, isDemoMode, saveAutonomy } from '../../features/b/api';
import {
  Button,
  Card,
  ChoiceGroup,
  Screen,
  StateLine,
  statusIcon,
  ToggleRow,
} from '../../features/b/components/ui';
import { applyAutonomyLevel, canEnableAutonomySwitch } from '../../features/b/rules';
import type { AutonomyView } from '../../features/b/viewmodels';

type SwitchKey = 'allowTimeShift' | 'allowReminderFix' | 'allowEquivalentSwap';

export default function AutonomyScreen() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<AutonomyView | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      setDraft(await fetchAutonomy());
    } catch (e) {
      setError(e instanceof Error ? e.message : '自主权设置加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const loaded = await fetchAutonomy();
        if (active) setDraft(loaded);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : '自主权设置加载失败');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  function selectLevel(level: AutonomyLevel) {
    setDraft((previous) => (previous ? applyAutonomyLevel(previous, level) : previous));
    setNotice('已按级别上限收敛单项权限；实质变化仍需在调整流程中确认');
  }

  function toggleSwitch(key: SwitchKey, next: boolean) {
    if (next && draft && !canEnableAutonomySwitch(draft.level, key)) {
      setNotice('该权限超出当前级别上限，不能在此页面开启');
      return;
    }
    setDraft((previous) => (previous ? { ...previous, [key]: next } : previous));
  }

  async function handleSave() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await saveAutonomy({
        level: draft.level,
        allowTimeShift: draft.allowTimeShift,
        allowReminderFix: draft.allowReminderFix,
        allowEquivalentSwap: draft.allowEquivalentSwap,
        baseRevision: draft.revision,
      });
      setDraft(saved);
      setNotice(`自主权设置已保存`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '自主权保存失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen
      title="自主权"
      subtitle="控制 Agent 可自动执行的低风险维护范围；保守为默认。"
      demo={isDemoMode()}
      loading={loading}
      error={error}
      onRetry={saving ? undefined : () => void load()}
    >
      {draft ? (
        <>
          <Card title="维护级别">
            <ChoiceGroup disabled={saving}
              label="选择级别"
              options={[
                { value: 'conservative', label: '保守（默认，不自动维护）' },
                { value: 'balanced', label: '平衡（时段内平移与提醒冲突修正）' },
                { value: 'active', label: '积极（额外允许审核等价组内替换）' },
              ]}
              value={draft.level}
              onChange={selectLevel}
            />
          </Card>

          <Card title="选择允许自动执行的操作">
            <ToggleRow disabled={saving}
              label="允许在可用时段内平移时间"
              description="仅在平衡或积极级别可用"
              value={draft.allowTimeShift}
              canEnable={canEnableAutonomySwitch(draft.level, 'allowTimeShift')}
              onChange={(next) => toggleSwitch('allowTimeShift', next)}
            />
            <ToggleRow disabled={saving}
              label="允许修正提醒冲突"
              value={draft.allowReminderFix}
              canEnable={canEnableAutonomySwitch(draft.level, 'allowReminderFix')}
              onChange={(next) => toggleSwitch('allowReminderFix', next)}
            />
            <ToggleRow disabled={saving}
              label="允许审核等价组内同目标、同时长替换"
              value={draft.allowEquivalentSwap}
              canEnable={canEnableAutonomySwitch(draft.level, 'allowEquivalentSwap')}
              onChange={(next) => toggleSwitch('allowEquivalentSwap', next)}
            />
          </Card>

          <StateLine
            tone="warning"
            icon="!"
            text="目标、每周实例数、每日总负担与提醒上限的实质变化必须单独确认；无授权或基础校验失败不能靠本页开启绕过。"
          />
          <Button label={saving ? '保存中…' : '保存设置'} onPress={handleSave} loading={saving} />
          {notice ? <StateLine tone="info" icon={statusIcon.info} text={notice} /> : null}
        </>
      ) : null}
    </Screen>
  );
}
