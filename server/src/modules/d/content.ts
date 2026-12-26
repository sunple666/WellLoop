import type {
  ActionVersion,
  HealthContent,
  Topic,
} from '@wellloop/contracts/types';
import { DomainError } from './errors.ts';
import type { Clock } from './time.ts';
import { systemClock } from './time.ts';

export interface ActionQuery {
  topicCode?: string;
  maxDurationMinutes?: number;
  equivalenceGroup?: string;
}

export class ContentLibrary {
  private readonly topics = new Map<string, Topic>();
  private readonly actions = new Map<string, ActionVersion>();
  private readonly health = new Map<string, HealthContent>();

  private readonly clock: Clock;

  constructor(clock: Clock = systemClock) {
    this.clock = clock;
  }

  seedTopics(items: Topic[]): number {
    let added = 0;
    for (const item of items) {
      if (!this.topics.has(item.code)) {
        this.topics.set(item.code, { ...item });
        added += 1;
      }
    }
    return added;
  }

  /** Idempotent by (actionId, actionVersion). */
  seedActions(items: ActionVersion[]): number {
    let added = 0;
    for (const item of items) {
      const key = this.actionKey(item.actionId, item.actionVersion);
      if (!this.actions.has(key)) {
        this.actions.set(key, { ...item, conditions: [...item.conditions] });
        added += 1;
      }
    }
    return added;
  }

  /** Idempotent by (id, version). */
  seedHealthContent(items: HealthContent[]): number {
    let added = 0;
    for (const item of items) {
      const key = `${item.id}:v${item.version}`;
      if (!this.health.has(key)) {
        this.health.set(key, { ...item });
        added += 1;
      }
    }
    return added;
  }

  listTopics(): Topic[] {
    const now = this.clock().getTime();
    const codes = new Set<string>();
    for (const action of this.actions.values()) {
      if (this.isApprovedNow(action, now)) codes.add(action.topicCode);
    }
    for (const content of this.health.values()) {
      if (content.reviewStatus === 'approved') codes.add(content.topicCode);
    }
    return [...codes]
      .map((code) => this.topics.get(code) ?? { code, title: code })
      .sort((a, b) => a.code.localeCompare(b.code));
  }

  getTopic(code: string): Topic | undefined {
    return this.topics.get(code);
  }

  /** Latest approved, effective version per actionId. */
  listApprovedActions(topicCode?: string): ActionVersion[] {
    const now = this.clock().getTime();
    const latest = new Map<string, ActionVersion>();
    for (const action of this.actions.values()) {
      if (topicCode && action.topicCode !== topicCode) continue;
      if (!this.isApprovedNow(action, now)) continue;
      const current = latest.get(action.actionId);
      if (!current || action.actionVersion > current.actionVersion) {
        latest.set(action.actionId, action);
      }
    }
    return [...latest.values()].sort((a, b) => a.actionId.localeCompare(b.actionId));
  }

  findApprovedAction(actionId: string, actionVersion?: number): ActionVersion | undefined {
    const now = this.clock().getTime();
    if (actionVersion !== undefined) {
      const action = this.actions.get(this.actionKey(actionId, actionVersion));
      return action && this.isApprovedNow(action, now) ? action : undefined;
    }
    return this.listApprovedActions().find((a) => a.actionId === actionId);
  }

  assertApproved(actionId: string, actionVersion: number): ActionVersion {
    const action = this.findApprovedAction(actionId, actionVersion);
    if (!action) {
      throw new DomainError('CONTENT_NOT_APPROVED', `行动 ${actionId}@${actionVersion} 未审核或未生效`);
    }
    return action;
  }

  searchApprovedActions(query: ActionQuery): ActionVersion[] {
    return this.listApprovedActions(query.topicCode).filter((action) => {
      if (query.maxDurationMinutes !== undefined && action.durationMinutes > query.maxDurationMinutes) {
        return false;
      }
      if (query.equivalenceGroup !== undefined && action.equivalenceGroup !== query.equivalenceGroup) {
        return false;
      }
      return true;
    });
  }

  listHealthContent(topicCode?: string): HealthContent[] {
    const latest = new Map<string, HealthContent>();
    for (const item of this.health.values()) {
      if (item.version > (latest.get(item.id)?.version ?? 0)) latest.set(item.id, item);
    }
    return [...latest.values()]
      .filter((item) => item.reviewStatus === 'approved')
      .filter((item) => (topicCode ? item.topicCode === topicCode : true))
      .sort((a, b) => a.topicCode.localeCompare(b.topicCode) || a.id.localeCompare(b.id));
  }

  disableAction(actionId: string, actionVersion?: number): void {
    const targets = [...this.actions.values()].filter(
      (a) => a.actionId === actionId && (actionVersion === undefined || a.actionVersion === actionVersion),
    );
    if (targets.length === 0) throw new DomainError('NOT_FOUND', '行动不存在');
    for (const action of targets) action.reviewStatus = 'retired';
  }

  /** Re-approve a previous version and retire newer versions. */
  rollbackAction(actionId: string, toVersion: number): void {
    const target = this.actions.get(this.actionKey(actionId, toVersion));
    if (!target) throw new DomainError('NOT_FOUND', '目标行动版本不存在');
    for (const action of this.actions.values()) {
      if (action.actionId !== actionId) continue;
      if (action.actionVersion > toVersion) action.reviewStatus = 'retired';
    }
    target.reviewStatus = 'approved';
    if (Date.parse(target.effectiveAt) > this.clock().getTime()) {
      target.effectiveAt = this.clock().toISOString();
    }
  }

  private actionKey(actionId: string, actionVersion: number): string {
    return `${actionId}:v${actionVersion}`;
  }

  private isApprovedNow(action: ActionVersion, now: number): boolean {
    return action.reviewStatus === 'approved' && Date.parse(action.effectiveAt) <= now;
  }
}
