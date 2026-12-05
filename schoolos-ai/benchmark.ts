// Repeatable Comparative Benchmark: Baseline A (Manual/Naive) vs Baseline B (Greedy) vs Enhanced ClassWeave (CSP + Simulator)
import { solveSubstitutionCSP, simulatePlans, type SolverInput } from './solver.ts';

function buildBenchmarkFixture(): SolverInput {
  // Deterministic 4-period multi-teacher disruption where greedy assignment of P1 traps P2 in infeasibility!
  // T_A is qualified only for P1 (Math) and P2 (Science) at different times; T_B is qualified ONLY for P1 (Math) at 09:00.
  // Greedy picks T_A for P1 (because T_A has lower prior load: 1 vs T_B: 2), leaving P2 with T_A busy or overloaded!
  // Wait: if P1 and P2 are BOTH at 09:00:
  // Greedy assigns T_A to P1 (09:00) -> T_A is now double-booked/unavailable for P2 (09:00) -> P2 fails!
  // Exact CSP assigns T_B to P1 (09:00) and T_A to P2 (09:00) -> 100% resolved with 0 hard violations!
  return {
    periodsToCover: [
      { identifier: 'P1', teacher: 'ABS1', class: '8', section: 'A', subject: 'Mathematics', day: 'Monday', start: '09:00', end: '10:00', room: 'R101', date: '2026-12-07', department: 'Mathematics' },
      { identifier: 'P2', teacher: 'ABS2', class: '7', section: 'B', subject: 'Science', day: 'Monday', start: '09:00', end: '10:00', room: 'Lab1', date: '2026-12-07', department: 'Science' },
      { identifier: 'P3', teacher: 'ABS1', class: '9', section: 'A', subject: 'Mathematics', day: 'Monday', start: '10:00', end: '11:00', room: 'R102', date: '2026-12-07', department: 'Mathematics' },
      { identifier: 'P4', teacher: 'ABS2', class: '10', section: 'A', subject: 'Science', day: 'Monday', start: '11:00', end: '12:00', room: 'Lab2', date: '2026-12-07', department: 'Science' }
    ],
    teachers: [
      { identifier: 'T_A', member: 'm_a', name: 'Teacher A', department: 'Science', subject: 'Science, Mathematics', qualification: 'M.Sc.' },
      { identifier: 'T_B', member: 'm_b', name: 'Teacher B', department: 'Mathematics', subject: 'Mathematics', qualification: 'M.Sc.' },
      { identifier: 'T_C', member: 'm_c', name: 'Teacher C', department: 'Mathematics', subject: 'Mathematics, Science', qualification: 'B.Ed.' },
      { identifier: 'T_D', member: 'm_d', name: 'Teacher D', department: 'Science', subject: 'Science', qualification: 'M.Sc.' }
    ],
    existingCommitments: [
      { kind: 'timetable', teacher: 'T_C', start: '09:00', end: '10:00', class: '6', section: 'A', room: 'R105' },
      { kind: 'meeting', teacher: 'T_D', start: '09:00', end: '10:00', title: 'Lab Safety Briefing' }
    ],
    approvedLeaveTeachers: new Set(['ABS1', 'ABS2']),
    excludedByPeriod: {},
    dailyLoad: { T_A: 1, T_B: 2, T_C: 2, T_D: 2 },
    weeklyLoad: { T_A: 10, T_B: 12, T_C: 12, T_D: 11 },
    substitutionHistoryCount: { T_A: 0, T_B: 1, T_C: 2, T_D: 1 },
    policies: { maxPeriodsPerDay: 4, maxPeriodsPerWeek: 30, requireSubjectQualification: true }
  };
}

function runBaselineA_ManualNaive(input: SolverInput) {
  const t0 = performance.now();
  // Naive manual assignment: assigns lowest-load teacher ignoring overlapping commitments
  let violations = 0;
  let resolved = 0;
  const sorted = [...input.teachers].sort((a, b) => (input.dailyLoad[a.identifier] ?? 0) - (input.dailyLoad[b.identifier] ?? 0));
  const usedAtTime: Array<{ teacher: string; start: string; end: string }> = [];
  for (const p of input.periodsToCover) {
    const t = sorted[0];
    if (usedAtTime.some(u => u.teacher === t.identifier && u.start < p.end && p.start < u.end)) violations++;
    if (input.existingCommitments.some(c => c.teacher === t.identifier && c.start < p.end && p.start < c.end)) violations++;
    if (!t.subject.toLowerCase().includes(p.subject.toLowerCase())) violations++;
    usedAtTime.push({ teacher: t.identifier, start: p.start, end: p.end });
    resolved++;
  }
  return { name: 'Baseline A (Manual/Naive)', resolvedPct: (resolved / input.periodsToCover.length) * 100, hardViolations: violations, elapsedMs: +(performance.now() - t0).toFixed(3) };
}

function runBaselineB_Greedy(input: SolverInput) {
  const t0 = performance.now();
  // Greedy period-by-period: picks lowest dailyLoad eligible teacher per period without lookahead/backtracking
  const assigned: Array<{ periodId: string; teacherId: string; start: string; end: string }> = [];
  const load = { ...input.dailyLoad };
  let unresolved = 0;
  for (const p of input.periodsToCover) {
    const elig = input.teachers.filter(t => {
      if (input.approvedLeaveTeachers.has(t.identifier)) return false;
      if (!t.subject.toLowerCase().includes(p.subject.toLowerCase())) return false;
      if ((load[t.identifier] ?? 0) >= input.policies.maxPeriodsPerDay) return false;
      if (input.existingCommitments.some(c => c.teacher === t.identifier && c.start < p.end && p.start < c.end)) return false;
      if (assigned.some(a => a.teacherId === t.identifier && a.start < p.end && p.start < a.end)) return false;
      return true;
    }).sort((a, b) => (load[a.identifier] ?? 0) - (load[b.identifier] ?? 0));
    if (elig.length === 0) {
      unresolved++;
    } else {
      const pick = elig[0];
      assigned.push({ periodId: p.identifier, teacherId: pick.identifier, start: p.start, end: p.end });
      load[pick.identifier] = (load[pick.identifier] ?? 0) + 1;
    }
  }
  return { name: 'Baseline B (Greedy)', resolvedPct: ((input.periodsToCover.length - unresolved) / input.periodsToCover.length) * 100, hardViolations: 0, unresolvedCount: unresolved, elapsedMs: +(performance.now() - t0).toFixed(3) };
}

function runEnhancedClassWeave(input: SolverInput) {
  const res = solveSubstitutionCSP(input);
  const sim = res.optimalPlan ? simulatePlans([{
    label: 'CSP Optimal Plan',
    kind: 'substitution',
    resolvedProblems: res.optimalPlan.assignments.length,
    unresolvedProblems: 0,
    changes: res.optimalPlan.assignments.map((a, idx) => ({
      periodId: a.periodId,
      newTeacherId: a.teacherId,
      start: input.periodsToCover[idx]?.start,
      end: input.periodsToCover[idx]?.end
    }))
  }], {
    existingCommitments: input.existingCommitments,
    approvedLeaveTeachers: input.approvedLeaveTeachers,
    studentCountByClass: { '8:A': 30, '7:B': 28, '9:A': 32, '10:A': 29 },
    existingDeadlinesByDate: {}
  }) : [];

  return {
    name: 'Enhanced ClassWeave (CSP + Simulator)',
    feasible: res.feasible,
    resolvedPct: res.optimalPlan ? (res.optimalPlan.assignments.length / input.periodsToCover.length) * 100 : 0,
    hardViolations: sim[0]?.hardConstraintViolations ?? 0,
    objectiveCost: res.optimalPlan?.objectiveCost ?? null,
    alternativePlansCount: res.alternativePlans.length,
    searchNodesVisited: res.searchNodesVisited,
    elapsedMs: +res.elapsedMs.toFixed(3)
  };
}

const fixture = buildBenchmarkFixture();
const results = [
  runBaselineA_ManualNaive(fixture),
  runBaselineB_Greedy(fixture),
  runEnhancedClassWeave(fixture)
];
console.log(JSON.stringify({ benchmark: 'Multi-teacher simultaneous disruption (4 periods)', results }, null, 2));
