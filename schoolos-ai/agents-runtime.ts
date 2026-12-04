import type { DatabaseSync } from 'node:sqlite';

import {
  buildGraph,
  newMemory,
  type Memory
} from './agents-graph.ts';

import {
  agents,
  eventRoute,
  isCoverageProposal,
  makeTools,
  type Event
} from './agents-tools.ts';

import type { Reasoner } from './agents-model.ts';

import {
  record,
  type Role,
  type State
} from './school.ts';


type Row = {
  id: string;
  status: string;
  memory: string;
  attempts: number;
  updated: string;
  error: string | null;
};


export function createAgentRuntime(
  db: DatabaseSync,
  snapshot: () => State,
  model?: Reasoner
) {

  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      memory TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      updated TEXT NOT NULL,
      lease_until INTEGER,
      error TEXT
    );

    CREATE INDEX IF NOT EXISTS agent_run_queue
    ON agent_runs(status, updated);

    CREATE TABLE IF NOT EXISTS agent_communications (
      run_id TEXT PRIMARY KEY REFERENCES agent_runs(id),
      entity TEXT NOT NULL,
      decision TEXT NOT NULL,
      body TEXT NOT NULL,
      reviewed_by TEXT NOT NULL,
      reviewed_at TEXT NOT NULL
    );
  `);


  const push = db.prepare(`
    INSERT OR IGNORE INTO agent_runs
    (id, status, memory, updated)
    VALUES (?, 'queued', ?, ?)
  `);

  const get = db.prepare(`
    SELECT id, status, memory, attempts, updated, error
    FROM agent_runs
    WHERE id = ?
  `);

  const renew = db.prepare(`
    UPDATE agent_runs
    SET memory = ?, updated = ?, lease_until = ?
    WHERE id = ? AND status = 'running' AND attempts = ?
  `);

  const claim = db.prepare(`
    UPDATE agent_runs
    SET
      status = 'running',
      attempts = attempts + 1,
      updated = ?,
      lease_until = ?,
      error = NULL
    WHERE id = (
      SELECT id
      FROM agent_runs
      WHERE status = 'queued'
         OR (status = 'running' AND lease_until <= ?)
      ORDER BY updated, id
      LIMIT 1
    )
    RETURNING id, status, memory, attempts, updated, error
  `);

  const done = db.prepare(`
    UPDATE agent_runs
    SET
      status = 'complete',
      memory = ?,
      updated = ?,
      lease_until = NULL
    WHERE id = ? AND status = 'running' AND attempts = ?
  `);

  const fail = db.prepare(`
    UPDATE agent_runs
    SET
      status = 'failed',
      updated = ?,
      error = ?,
      lease_until = NULL
    WHERE id = ? AND status = 'running' AND attempts = ?
  `);

  const reschedule = db.prepare(`
    UPDATE agent_runs
    SET
      status = 'queued',
      updated = ?,
      error = NULL
    WHERE id = ?
      AND status = 'failed'
      AND attempts < 3
  `);

  const list = db.prepare(`
    SELECT id, status, memory, attempts, updated, error
    FROM agent_runs
    ORDER BY rowid DESC
    LIMIT 40
  `);

  const communication = db.prepare(`
    SELECT entity, decision, reviewed_by, reviewed_at
    FROM agent_communications
    WHERE run_id = ?
  `);

  const savesCommunication = db.prepare(`
    INSERT INTO agent_communications
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const lastDecision = db.prepare(`
    SELECT decision
    FROM agent_communications
    WHERE entity = ?
    ORDER BY reviewed_at DESC
    LIMIT 1
  `);


  const now = () => new Date().toISOString();

  const tools = makeTools(
    snapshot,
    entity => String(lastDecision.get(entity)?.decision ?? 'none')
  );

  const catalog = Object.entries(agents).map(
    ([id, agent]) => ({ id, ...agent })
  );

  let running = false;


  // Add an event to the agent execution queue.

  function enqueue(event: Event, state?: State) {
    if (!eventRoute(event.type).length) return;
    if (isCoverageProposal(event.type) && event.coverageVersion === undefined) {
      const coverageVersion = (state ?? snapshot()).cases.find(item => item.id === event.entity)?.plan?.version;
      event = { ...event, coverageVersion };
    }
    push.run(event.id, JSON.stringify(newMemory(event)), event.at);
  }


  // Process new school events.

  function enqueueNew(
    before: string | undefined,
    state: State,
    role: Role
  ) {

    const events = state.school!.activity;

    const original = before
      ? events.findIndex(item => item.id === before)
      : events.length;

    for (
      const event of events
        .slice(0, original < 0 ? events.length : original)
        .reverse()
    ) {

      const raw = event.payload?.students;

      const subjectIds = Array.isArray(raw)
        ? raw.filter(
            (id): id is string => typeof id === 'string'
          )
        : undefined;

      enqueue({
        id: event.id,
        type: event.type,
        entity: event.entity,
        role,
        at: event.at,
        subjectIds
      }, state);

    }

  }


  // Execute one pending agent workflow.

  async function step(): Promise<boolean> {

    if (running) return false;

    const lease = () => Date.now() + 180000;

    const row = claim.get(
      now(),
      lease(),
      Date.now()
    ) as Row | undefined;

    if (!row) return false;

    running = true;

    try {

      if (row.attempts > 3) {

        fail.run(
          now(),
          'Recovery limit reached.',
          row.id,
          row.attempts
        );

        return true;
      }

      const graph = buildGraph(
        snapshot,
        tools,
        memory => {
          if (!renew.run(JSON.stringify(memory), now(), lease(), row.id, row.attempts).changes) {
            throw Error('The agent run was recovered by another worker.');
          }
        },
        model
      );

      const initial: Memory = JSON.parse(row.memory);

      const result = await graph.invoke(
        { memory: initial },
        {
          recursionLimit: 16,
          signal: AbortSignal.timeout(125000)
        }
      );
      if (result.memory.phase !== 'done') throw Error('The agent graph ended before verification.');

      done.run(
        JSON.stringify(result.memory),
        now(),
        row.id,
        row.attempts
      );

    } catch (error) {

      const failed = fail.run(
        now(),
        'A workflow step failed. Review the logs and retry from the saved checkpoint.',
        row.id,
        row.attempts
      );
      if (failed.changes) console.error('Agent workflow failed:', error instanceof Error ? error.message : 'Unknown error');

    } finally {

      running = false;

    }

    return true;
  }


  // Approve or reject a communication.

  function confirmCommunication(
    state: State,
    id: string,
    role: Role,
    decision: 'approve' | 'reject'
  ) {

    if (role !== 'coordinator' && role !== 'principal') {
      throw Error('School operations permission required.');
    }

    const row = get.get(id) as Row | undefined;

    if (!row || row.status !== 'complete') {
      throw Error('This workflow is not ready for review.');
    }

    const memory: Memory = JSON.parse(row.memory);

    const approval = memory.approval;

    if (
      approval?.kind !== 'communication' ||
      communication.get(id)
    ) {
      throw Error(
        'This communication was already reviewed or is unavailable.'
      );
    }

    const item = state.support.find(
      s => s.id === approval.entity && s.status !== 'review'
    );

    if (!item?.draft) {
      throw Error('The underlying family message is unavailable.');
    }

    savesCommunication.run(
      id,
      item.id,
      decision === 'approve'
        ? 'approved · simulated dispatch recorded'
        : 'rejected',
      decision === 'approve' ? item.draft : '',
      role,
      now()
    );

    record(
      state.school!,
      role,
      decision === 'approve'
        ? 'COMMUNICATION_APPROVED'
        : 'COMMUNICATION_REJECTED',
      item.id,
      decision === 'approve'
        ? 'Authorized demo dispatch recorded. No external provider was contacted.'
        : 'Staff rejected the proposed dispatch.'
    );

  }


  // Return agent execution information for the dashboard.

  function dashboard() {

    const current = snapshot();

    const runs = (list.all() as Row[]).map(row => {

      const memory: Memory = JSON.parse(row.memory);

      const approval = memory.approval;

      const item = approval?.kind === 'support'
        ? current.support.find(
            item => item.id === approval.entity
          )
        : undefined;

      const caseRecord = approval?.kind === 'coverage'
        ? current.cases.find(
            item => item.id === approval.entity
          )
        : undefined;

      const decision = approval?.kind === 'communication'
        ? communication.get(row.id)
        : undefined;

      let resolved = approval;


      // FIXED: Safely access the optional plan.

      if (approval && caseRecord) {

        resolved = {
          ...approval,

          status:
            caseRecord.plan?.version !== approval.version
              ? 'superseded'
              : caseRecord.plan?.approved
                ? 'approved'
                : 'pending'
        };

      }


      if (approval && item) {

        resolved = {
          ...approval,

          status: item.status === 'review'
            ? 'pending'
            : 'approved'
        };

      }


      if (approval && decision) {

        resolved = {
          ...approval,

          status: String(decision.decision).startsWith('approved')
            ? 'approved'
            : 'rejected'
        };

      }


      const draft =
        approval?.kind === 'communication' &&
        resolved?.status === 'pending'
          ? current.support.find(
              item => item.id === approval.entity
            )?.draft
          : undefined;


      return {

        id: row.id,

        status: row.status,

        attempts: row.attempts,

        updated: row.updated,

        error: row.error,

        event: memory.event.type,

        active: memory.active,

        task: memory.task,

        selected: memory.selected,

        trace: memory.trace,

        findings: memory.findings.map(
          ({ agent, summary, mode, next }) => ({
            agent,
            summary,
            mode,
            next
          })
        ),

        approval: resolved,

        draft,

        decision

      };

    });


    return {

      catalog,

      runs,

      source: 'Synthetic demo records',

      model: model ? model.name + ' · configured provider' : 'Deterministic fallback · Gemini is unconfigured'

    };

  }


  return {

    enqueue,

    enqueueNew,

    step,

    dashboard,

    confirmCommunication,

    retry: (id: string) =>
      Number(reschedule.run(now(), id).changes) === 1

  };

}
