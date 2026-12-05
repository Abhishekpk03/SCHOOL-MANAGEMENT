import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import type { DatabaseSync } from 'node:sqlite';
import { geminiFailure, GeminiError, type Reasoner } from './agents-model.ts';

const routes: Record<string, { specialist: string; actions: string[] }> = {
  ATTENDANCE_RECORDED: { specialist: 'Attendance', actions: ['record-verification', 'review-attendance'] },
  ATTENDANCE_CORRECTED: { specialist: 'Attendance', actions: ['record-verification', 'review-attendance'] },
  ASSIGNMENT_GRADED: { specialist: 'Academic Performance', actions: ['record-verification', 'review-learning-support'] },
  TIMETABLE_UPDATED: { specialist: 'Timetable', actions: ['record-verification', 'review-timetable'] },
  ASSIGNMENT_PUBLISHED: { specialist: 'Academic and Timetable', actions: ['keep-date', 'review-alternate-date'] },
  DEPARTMENT_RESPONSIBILITY_DELEGATED: { specialist: 'Teacher Workload', actions: ['keep-delegation', 'review-workload'] },
  DELEGATION_COMPLETED: { specialist: 'Monitoring', actions: ['record-completion', 'verify-completion'] },
  DEPARTMENT_ISSUE_ESCALATED: { specialist: 'Monitoring', actions: ['verify-status', 'review-escalation'] },
  LESSON_RECOVERY_REQUIRED: { specialist: 'Timetable Recovery', actions: ['review-recovery'] },
  REPLANNING_REQUIRED: { specialist: 'Monitoring and Replanning', actions: ['review-open-offers', 'escalate-to-principal'] }
};

const state = Annotation.Root({
  type: Annotation<string>(),
  evidence: Annotation<Record<string, unknown>>(),
  recommendation: Annotation<string>()
});

export function createCoordinationAgent(db: DatabaseSync, model?: Reasoner) {
  const graph = new StateGraph(state)
    .addNode('specialist', async ({type, evidence}) => {
      const route = routes[type];
      const available = route.actions.filter(action =>
        !(evidence.congestion === 'blocked_hard_conflict' && action === 'keep-date'));
      const output = await model!.generate({
        instructions: 'You are the ' + route.specialist + ' specialist. Choose one permitted review action supported by the current evidence. ' +
          'This is advice only. Existing staff review decisions and approvals remain authoritative.',
        context: { evidence, available },
        schema: {type:'object', required:['action'], properties:{action:{type:'string', enum:available}}},
        signal: AbortSignal.timeout(34000)
      }) as {action?: string} | null;
      if (!output?.action || !available.includes(output.action)) throw new GeminiError('Specialist selected an unsupported review action.');
      return { recommendation: output.action };
    })
    .addEdge(START, 'specialist')
    .addEdge('specialist', END)
    .compile();

  let busy = false;
  async function step() {
    if (!model || busy) return;
    db.prepare(`INSERT OR IGNORE INTO coord_agent_reviews(event,status,updated)
      SELECT review.event,'queued',review.updated FROM coord_local_reviews review
      LEFT JOIN coord_agent_reviews agent ON agent.event=review.event
      WHERE agent.event IS NULL AND review.status IN ('checked','awaiting-review')
      ORDER BY review.updated,review.event LIMIT 30`).run();
    const run = db.prepare(`UPDATE coord_agent_reviews SET attempts=attempts+1,status='running',lease=?,model=?,updated=?
      WHERE event=(SELECT event FROM coord_agent_reviews WHERE
       (status='queued' AND due<=?) OR (status='running' AND lease<=?)
       ORDER BY updated,event LIMIT 1)
      RETURNING event,attempts`).get(Date.now()+45000, model.name, new Date().toISOString(), Date.now(), Date.now()) as {event:string;attempts:number} | undefined;
    if (!run) return;
    busy = true;
    const save = db.prepare(`UPDATE coord_agent_reviews SET status=?, lease=NULL, due=?, recommendation=?, error=?, updated=?
      WHERE event=? AND attempts=? AND status='running'`);
    try {
      const review = db.prepare('SELECT type,status,outcome FROM coord_local_reviews WHERE event=?').get(run.event) as {type:string;status:string;outcome:string};
      if (!routes[review.type]) throw new GeminiError('No specialist is registered for this review.');
      if (run.attempts > 3) throw new GeminiError('Specialist recovery attempt limit reached.');
      const result = await graph.invoke({type:review.type,evidence:{...JSON.parse(review.outcome),reviewStatus:review.status}}, {recursionLimit:5});
      save.run('completed',0,result.recommendation,null,new Date().toISOString(),run.event,run.attempts);
    } catch (error) {
      const retry = run.attempts < 3 && (!(error instanceof GeminiError) || error.retryable);
      save.run(retry?'queued':'failed',retry?Date.now()+run.attempts*60000:0,null,geminiFailure(error),new Date().toISOString(),run.event,run.attempts);
    } finally {
      busy = false;
    }
  }
  return {step};
}
