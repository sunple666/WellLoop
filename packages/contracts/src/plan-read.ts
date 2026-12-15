// Read projections required by C03, based on docs/api-contract.md.
// D owns formal plan persistence, lifecycle and instance creation; pending D review.
export interface ActionRef {
  actionId: string;
  actionVersion: number;
  title: string;
  durationMinutes: number;
  source: { title: string; url: string };
  reviewedAt: string;
}
export interface PlanTemplate extends ActionRef {
  weekdays: number[];
  startTime: string;
  rationale: string;
}
export interface Plan {
  id: string;
  version: number;
  status: 'active' | 'paused';
  goalId: string;
  timezone: string;
  templates: PlanTemplate[];
}
export interface PlannedInstance {
  id: string;
  planId: string;
  planVersion: number;
  action: ActionRef;
  scheduledAt: string;
  dueAt: string;
}
