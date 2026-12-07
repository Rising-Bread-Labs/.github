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

async function runScenario({ action, mode = 'event', pr = {}, issues = [], laterIssues = [], currentStatuses = {},
  linked = [7], membership = [], projectNumber = '', signal = {}, head = {}, expectedProject = 7 }) {
  const updates = [];
  const existingStatuses = new Map(Object.entries(currentStatuses));
  const env = {
    PROJECT_NUMBER: projectNumber,
    STATUS_SELECTED_FOR_DEVELOPMENT: 'Selected for development',
    STATUS_IN_PROGRESS: 'In progress',
    STATUS_IN_REVIEW: 'In review',
  };
  const board = number => typeof number === 'number' ? { number, closed: false, owner: { login: 'Rising-Bread-Labs' } } : number;
  const page = nodes => ({ nodes, pageInfo: { hasNextPage: false } });
  const gh = {
    rest: { pulls: { async get() { return { data: { head } }; } } },
    async graphql(query, variables) {
      if (query.includes('projectsV2(first:')) {
        return { repository: { projectsV2: page(linked.map(board)) } };
      }
      if (query.includes('projectItems(first:')) {
        return { repository: { pullRequest: { projectItems: page(membership.map(n => ({ project: board(n) }))) } } };
      }
      if (query.includes('projectV2(number:')) {
        assert.equal(variables.number, expectedProject);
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
  const event = action ? { action, pull_request: { number: 42 } } : { repository: { id: 123 }, workflow_run: { display_title: 'PR #42', pull_requests: [{ number: 42, base: { repo: { id: 123 } } }], ...signal } };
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

test('uses the PR’s existing board when repository links are absent or ambiguous', async () => {
  for (const linked of [[], [4, 7]]) {
    assert.deepEqual(await runScenario({ action: 'opened', linked, membership: [7] }), ['progress']);
  }
});

test('ambiguous or absent destinations require a selection before any update', async () => {
  for (const [linked, membership] of [[[], []], [[4, 7], []], [[4, 7], [4, 7]], [[4, 7], [9]]]) {
    await assert.rejects(runScenario({ action: 'opened', linked, membership }), /Cannot identify one open organization Project/);
  }
  assert.deepEqual(await runScenario({ action: 'opened', linked: [4, 7], projectNumber: '4', expectedProject: 4 }), ['progress']);
});

test('ignores closed boards and boards owned outside the organization', async () => {
  const linked = [7, { number: 2, closed: true, owner: { login: 'Rising-Bread-Labs' } }, { number: 3, owner: {} }];
  assert.deepEqual(await runScenario({ action: 'opened', linked }), ['progress']);
});

test('checks the PR association or fork head before processing a review signal', async () => {
  const review = { mode: 'review_reconcile', pr: { reviewDecision: 'APPROVED' } };
  const signal = { pull_requests: [], head_repository: { id: 88 }, head_branch: 'work' };
  const head = { repo: { id: 88 }, ref: 'work' };
  assert.deepEqual(await runScenario({ ...review, signal, head }), ['review']);
  await assert.rejects(runScenario({ ...review, signal, head: { ...head, ref: 'other' } }), /does not match/);
  await assert.rejects(runScenario({ ...review, signal, head: { ...head, repo: { id: 99 } } }), /does not match/);
  await assert.rejects(runScenario({ ...review, signal: { display_title: 'PR #42 extra' } }), /missing its PR number/);
  await assert.rejects(runScenario({ ...review, signal: { display_title: 'PR #43' } }), /does not match/);
});
