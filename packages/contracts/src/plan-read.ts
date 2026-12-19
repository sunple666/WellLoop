// Read projections required by C03. Canonical D declarations live in content.ts
// and plans.ts; this file keeps the original C03 import paths stable.
export type { ActionRef } from './content.ts';
export type { Plan, PlannedInstance, PlanTemplate } from './plans.ts';
