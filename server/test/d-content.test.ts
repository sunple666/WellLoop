import assert from 'node:assert/strict';
import test from 'node:test';
import { DomainError } from '../src/modules/d/errors.ts';
import { ContentLibrary } from '../src/modules/d/content.ts';
import { SEED_ACTIONS, SEED_HEALTH_CONTENT, SEED_TOPICS } from '../src/modules/d/seed.ts';

test('content seeding is idempotent and only approved actions are listed', () => {
  const content = new ContentLibrary();
  assert.equal(content.seedActions(SEED_ACTIONS), SEED_ACTIONS.length);
  assert.equal(content.seedActions(SEED_ACTIONS), 0);
  assert.equal(content.seedTopics(SEED_TOPICS), SEED_TOPICS.length);
  assert.equal(content.seedTopics(SEED_TOPICS), 0);
  assert.equal(content.seedHealthContent(SEED_HEALTH_CONTENT), SEED_HEALTH_CONTENT.length);
  assert.equal(content.seedHealthContent(SEED_HEALTH_CONTENT), 0);

  const sedentary = content.listApprovedActions('reduce_sedentary');
  assert.equal(sedentary.length, 4);
  assert.ok(sedentary.every((action) => action.reviewStatus === 'approved'));
  assert.deepEqual(
    content.listTopics().map((topic) => topic.code),
    ['bedtime_prep', 'reduce_sedentary', 'regular_breaks'],
  );
});

test('disabled actions disappear and can be rolled back to the previous version', () => {
  const content = new ContentLibrary();
  content.seedActions([
    {
      ...SEED_ACTIONS[0],
      actionId: 'versioned',
      actionVersion: 1,
      title: 'old',
    },
    {
      ...SEED_ACTIONS[0],
      actionId: 'versioned',
      actionVersion: 2,
      title: 'new',
      effectiveAt: '2026-12-01T00:00:00.000Z',
    },
  ]);
  assert.equal(content.findApprovedAction('versioned')?.title, 'new');
  content.disableAction('versioned');
  assert.equal(content.findApprovedAction('versioned'), undefined);
  content.rollbackAction('versioned', 1);
  assert.equal(content.findApprovedAction('versioned')?.title, 'old');
  assert.throws(
    () => content.assertApproved('versioned', 2),
    (error: unknown) => error instanceof DomainError && error.code === 'CONTENT_NOT_APPROVED',
  );
});

test('health content is filterable by topic', () => {
  const content = new ContentLibrary();
  content.seedHealthContent(SEED_HEALTH_CONTENT);
  const first = SEED_HEALTH_CONTENT[0]!;
  content.seedHealthContent([{ ...first, version: 1, title: 'old' }]);
  assert.equal(content.listHealthContent().length, 12);
  assert.equal(content.listHealthContent().find(item => item.id === first.id)?.version, 2);
  assert.deepEqual(
    content.listHealthContent('bedtime_prep').map((item) => item.id),
    ['hc_bedtime', 'hc_bedtime_caffeine', 'hc_bedtime_room', 'hc_bedtime_weekend'],
  );
  assert.deepEqual(content.listHealthContent('missing'), []);
});
