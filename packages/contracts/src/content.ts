export type ReviewStatus = 'draft' | 'approved' | 'retired';

export interface ContentSource {
  title: string;
  url: string;
}

export interface Topic {
  code: string;
  title: string;
}

export interface ActionRef {
  actionId: string;
  actionVersion: number;
  title: string;
  durationMinutes: number;
  source: ContentSource;
  reviewedAt: string;
}

export interface ActionVersion extends ActionRef {
  topicCode: string;
  conditions: string[];
  reviewStatus: ReviewStatus;
  effectiveAt: string;
  equivalenceGroup: string | null;
}

export interface HealthContent {
  id: string;
  version: number;
  topicCode: string;
  title: string;
  body: string;
  source: ContentSource;
  reviewedAt: string;
  reviewStatus: ReviewStatus;
}

export interface ContentTopicsData {
  items: Topic[];
}

export interface ContentItemsData {
  items: HealthContent[];
}
