const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/project-pr-status.yml'), 'utf8');
const scriptBlock = workflow.split(/\n\s*script: \|\n/)[1];
if (!scriptBlock) throw new Error('Could not find the workflow script block');
const script = scriptBlock
  .split('\n')
  .filter(line => line.startsWith('            '))
  .map(line => line.slice(12))
  .join('\n');

async function runScenario({ action, mode = 'event', pr = {}, issues = [], laterIssues = [], currentStatuses = {} }) {
  const updates = [];
  const existingStatuses = new Map(Object.entries(currentStatuses));
  const env = {
    MODE: mode,
    PROJECT_NUMBER: '7',
    PULL_REQUEST_NUMBER: '42',
    STATUS_SELECTED_FOR_DEVELOPMENT: 'Selected for development',
    STATUS_IN_PROGRESS: 'In progress',
    STATUS_IN_REVIEW: 'In review',
  };
  const gh = {
    async graphql(query, variables) {
      if (query.includes('projectV2(number:')) {
        return { organization: { projectV2: { id: 'project-1', field: {
          id: 'status-field', options: [
            { id: 'selected', name: 'Selected for development' },
            { id: 'progress', name: 'In progress' },
            { id: 'review', name: 'In review' },
            { id: 'done', name: 'Done' },
          ],
        } } } };
      }
      if (query.includes('pullRequest(number:')) {
        return { repository: { pullRequest: {
          id: 'pr-node', number: 42, state: 'OPEN', isDraft: false,
          reviewDecision: null, isInMergeQueue: false,
          items: {
            nodes: mode === 'review_reconcile' ? pr.latestOpinionatedReviews?.nodes || [] : (variables.after ? laterIssues : issues),
            pageInfo: { hasNextPage: !variables.after && laterIssues.length > 0, endCursor: 'next' },
          },
          ...pr,
        } } };
      }
      if (query.includes('addProjectV2ItemById')) {
        const status = existingStatuses.get(variables.content) || null;
        return { addProjectV2ItemById: { item: {
          id: `item-${variables.content}`,
          fieldValueByName: status ? { name: status } : null,
        } } };
      }
      if (query.includes('updateProjectV2ItemFieldValue')) {
        updates.push(variables.option);
        return { updateProjectV2ItemFieldValue: { projectV2Item: { id: variables.item } } };
      }
      throw new Error(`Unexpected GraphQL request: ${query}`);
    },
  };
  const event = action ? { action, pull_request: { number: 42 } } : { workflow_run: { pull_requests: [{ number: 42 }] } };
  const context = { eventName: mode === 'review_reconcile' ? 'workflow_run' : 'pull_request_target', payload: event, repo: { owner: 'Rising-Bread-Labs', repo: 'demo' } };
  const core = { info() {}, setFailed(message) { throw new Error(message); } };
  const invoke = vm.runInNewContext(`(async () => { ${script}\n })()`, { process: { env }, context, core, github: gh, Map, Set, Number, Error });
  await invoke;
  return updates;
}

test('opened normal PR sets progress and its open closing issue selected', async () => {
  const updates = await runScenario({ action: 'opened', issues: [{ id: 'issue-1', number: 9, state: 'OPEN' }, { id: 'closed-issue', number: 8, state: 'CLOSED' }] });
  assert.deepEqual(updates, ['progress', 'selected']);
});

test('ready for review sets review and synchronization leaves status alone', async () => {
  assert.deepEqual(await runScenario({ action: 'ready_for_review' }), ['review']);
  assert.deepEqual(await runScenario({ action: 'synchronize' }), []);
});

test('review reconciliation follows current decision and ignores comment-only reviews', async () => {
  assert.deepEqual(await runScenario({ mode: 'review_reconcile', pr: { reviewDecision: 'CHANGES_REQUESTED', latestOpinionatedReviews: { nodes: [{ state: 'APPROVED' }] } } }), ['progress']);
  assert.deepEqual(await runScenario({ mode: 'review_reconcile', pr: { reviewDecision: 'APPROVED' } }), ['review']);
  assert.deepEqual(await runScenario({ mode: 'review_reconcile', pr: { latestOpinionatedReviews: { nodes: [{ state: 'CHANGES_REQUESTED' }, { state: 'APPROVED' }] } } }), ['progress']);
  assert.deepEqual(await runScenario({ mode: 'review_reconcile', pr: { latestOpinionatedReviews: { nodes: [] } } }), []);
});

test('draft PRs stay in progress and merge-queued PRs stay in review', async () => {
  assert.deepEqual(await runScenario({ action: 'ready_for_review', pr: { isDraft: true } }), ['progress']);
  assert.deepEqual(await runScenario({ action: 'synchronize', pr: { isInMergeQueue: true } }), ['review']);
});

test('later linked issue refresh preserves advanced statuses and closed PRs are skipped', async () => {
  assert.deepEqual(await runScenario({ action: 'edited', issues: [{ id: 'issue-1', number: 9, state: 'OPEN' }], currentStatuses: { 'issue-1': 'In progress' } }), []);
  assert.deepEqual(await runScenario({ action: 'ready_for_review', pr: { state: 'CLOSED' } }), []);
});

test('selects newly linked issues across pages while preserving advanced work on later events', async () => {
  const issue = id => ({ id, state: 'OPEN' });
  const updates = await runScenario({
    action: 'review_requested',
    issues: [issue('already-working')],
    currentStatuses: { 'already-working': 'In progress' },
    laterIssues: [issue('new-link')],
  });
  assert.deepEqual(updates, ['review', 'selected']);
});

test('ignores closed PRs and delayed queue events after removal', async () => {
  assert.deepEqual(await runScenario({ action: 'ready_for_review', pr: { state: 'MERGED' } }), []);
  assert.deepEqual(await runScenario({ action: 'enqueued', pr: { isInMergeQueue: false } }), []);
});
