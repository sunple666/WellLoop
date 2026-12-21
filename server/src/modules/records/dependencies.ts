import type { DatabaseSync } from 'node:sqlite';
import type { Plan, PlannedInstance, Preferences } from '@wellloop/contracts/types';
import { ApiError } from '../../lib/errors.ts';

export interface PlanInstanceSnapshot {
  ownerUserId: string;
  dataGeneration: number;
  retired: boolean;
  instance: PlannedInstance;
}
export interface InstanceRange {
  startAt: string;
  endAt: string;
  dataGeneration: number;
  serverTime: string;
}
export interface PostponeInput {
  instanceId: string;
  postponedTo: string;
  serverTime: string;
  dataGeneration: number;
  preferences: Preferences;
  recordedAt: string;
  originalScheduledAt: string;
  originalDueAt: string;
}
// D owns these implementations. All methods are synchronous and use the passed connection.
export interface PlanDependencies {
  getCurrentPlan(connection: DatabaseSync, userId: string, dataGeneration: number): Plan | null;
  listInstances(connection: DatabaseSync, userId: string, range: InstanceRange): PlanInstanceSnapshot[];
  getInstance(connection: DatabaseSync, userId: string, instanceId: string): PlanInstanceSnapshot | null;
  validateAndPostpone(connection: DatabaseSync, userId: string, input: PostponeInput): PlanInstanceSnapshot;
}
export function planDependencyUnavailable(dependency: keyof PlanDependencies): never {
  throw new ApiError(503, 'PLAN_DEPENDENCY_UNAVAILABLE', '正式计划或实例服务尚未接入或暂时不可用', { dependency });
}
export const missingPlanDependencies: PlanDependencies = {
  getCurrentPlan() { return planDependencyUnavailable('getCurrentPlan'); },
  listInstances() { return planDependencyUnavailable('listInstances'); },
  getInstance() { return planDependencyUnavailable('getInstance'); },
  validateAndPostpone() { return planDependencyUnavailable('validateAndPostpone'); },
};

export function queryValidInstances(connection: DatabaseSync, dependencies: PlanDependencies, userId: string, range: InstanceRange): PlannedInstance[] {
  const snapshots = dependencies.listInstances(connection, userId, range);
  if (!Array.isArray(snapshots)) return planDependencyUnavailable('listInstances');
  const ids = new Set<string>();
  const result: PlannedInstance[] = [];
  for (const snapshot of snapshots) {
    if (snapshot.ownerUserId !== userId) return planDependencyUnavailable('listInstances');
    if (snapshot.retired || snapshot.dataGeneration !== range.dataGeneration) continue;
    const instance = snapshot.instance;
    const scheduled = Date.parse(instance.scheduledAt);
    const due = Date.parse(instance.dueAt);
    if (!Number.isFinite(scheduled) || !Number.isFinite(due) || due <= scheduled || ids.has(instance.id)) {
      return planDependencyUnavailable('listInstances');
    }
    ids.add(instance.id);
    if (scheduled >= Date.parse(range.startAt) && scheduled < Date.parse(range.endAt)) result.push(instance);
  }
  return result.sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt) || a.id.localeCompare(b.id));
}
