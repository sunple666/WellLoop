# Development constraints

- Assignment 2 baseline: documents under `output/Assignment2_提交材料` in the team's course workspace. See docs/architecture.md. Do not use earlier SRS/design drafts as authority.
- Preserve the A/B/C/D boundaries in docs/development-plan.md. Implement only the assigned task; update shared API contracts when changing payloads.
- One Expo app and one Express backend. Server SQLite is authoritative; mobile SQLite is a cache/pending queue.
- Model tools: getPreferences, searchApprovedActions, getStats, validateDraft, saveDraft only. No direct active-plan, confirm, undo or delete access.
- PlanCommitService is the sole active-plan write path. Initial and material changes require confirmation; automatic changes require prior authorization and a 24-hour undo window.
- Keep records non-blocking; defer prompts during recording, editing and confirmation. Never count dismiss/defer as consent.
- No secrets/real personal data/raw conversations in source or logs. Test the behavior changed, not hypothetical features. Clearly mark unimplemented capabilities.
