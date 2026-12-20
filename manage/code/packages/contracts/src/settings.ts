// 目标与偏好。字段定义来自 docs/api-contract.md 第 2 节 M1 数据结构。
export type GoalStatus = 'active' | 'paused';

export interface Goal {
  id: string;
  goalCode: string;
  status: GoalStatus;
  revision: number;
}

export interface AvailableSlot {
  /** 1=周一 … 7=周日 */
  weekdays: number[];
  /** HH:mm */
  start: string;
  /** HH:mm */
  end: string;
}

export interface QuietHours {
  /** HH:mm，可跨午夜 */
  start: string;
  /** HH:mm */
  end: string;
}

export interface Preferences {
  revision: number;
  /** IANA 时区名，如 Asia/Shanghai */
  timezone: string;
  availableSlots: AvailableSlot[];
  /** 每日提醒上限，整数 0–10 */
  reminderLimit: number;
  quietHours: QuietHours | null;
}

/** PUT /goal 请求体 */
export interface UpdateGoalRequest {
  goalCode: string;
  baseRevision: number;
}

/** PUT /preferences 请求体；revision 由服务端维护，不提交 */
export type UpdatePreferencesRequest = Omit<Preferences, 'revision'> & {
  baseRevision: number;
};
