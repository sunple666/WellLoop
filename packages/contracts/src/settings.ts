export interface Goal {
  id: string;
  goalCode: string;
  status: 'active' | 'paused';
  revision: number;
}
export interface AvailableSlot {
  weekdays: number[];
  start: string;
  end: string;
}
export interface QuietHours { start: string; end: string }
export interface Preferences {
  revision: number;
  timezone: string;
  availableSlots: AvailableSlot[];
  reminderLimit: number;
  quietHours: QuietHours | null;
}
export interface PutGoalRequest { goalCode: string; baseRevision: number; dataGeneration?: number }
export type PutPreferencesRequest = Omit<Preferences, 'revision'> & { baseRevision: number; dataGeneration?: number };
export interface GoalResult { goal: Goal | null }
export interface PreferencesResult { preferences: Preferences | null }
export interface SettingsContext extends GoalResult, PreferencesResult { dataGeneration: number }
export interface GoalRevisionConflict { currentGoal: Goal | null }
export interface PreferencesRevisionConflict { currentPreferences: Preferences | null }
