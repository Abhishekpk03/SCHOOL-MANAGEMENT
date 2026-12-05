// Formal Constraint Satisfaction / Branch-and-Bound Solver & Counterfactual Impact Simulator
// Enforces hard scheduling constraints strictly and optimizes transparent weighted soft constraints.

export interface SolverPeriod {
  identifier: string;
  teacher: string;
  class: string;
  section: string;
  subject: string;
  day: string;
  start: string;
  end: string;
  room: string;
  date: string;
  department?: string;
  studentCount?: number;
}

export interface SolverTeacher {
  identifier: string;
  member: string | null;
  name: string;
  department: string;
  subject: string;
  qualification: string;
}

export interface ExistingCommitment {
  kind: 'timetable' | 'override' | 'meeting' | 'exam' | 'resource_booking';
  teacher?: string;
  class?: string;
  section?: string;
  room?: string;
  start: string;
  end: string;
  title?: string;
}

export interface SolverInput {
  periodsToCover: SolverPeriod[];
  teachers: SolverTeacher[];
  existingCommitments: ExistingCommitment[];
  approvedLeaveTeachers: Set<string>;
  excludedByPeriod: Record<string, string[]>;
  dailyLoad: Record<string, number>;
  weeklyLoad: Record<string, number>;
  substitutionHistoryCount: Record<string, number>;
  preservedAssignments?: Record<string, string>; // periodId -> teacherId
  policies: {
    maxPeriodsPerDay: number;
    maxPeriodsPerWeek: number;
    requireSubjectQualification: boolean;
    weights?: {
      crossDepartment?: number;
      nonPrimarySubject?: number;
      substitutionFairness?: number;
      consecutiveLoad?: number;
    };
  };
}

export interface CandidateAssignment {
  periodId: string;
  teacherId: string;
  memberId: string | null;
  teacherName: string;
  cost: number;
  reasons: string[];
}

export interface SolverPlan {
  assignments: CandidateAssignment[];
  objectiveCost: number;
  softBreakdown: {
    crossDepartmentPenalty: number;
    subjectContinuityPenalty: number;
    fairnessPenalty: number;
    consecutivePenalty: number;
  };
}

export interface SolverResult {
  feasible: boolean;
  optimalPlan: SolverPlan | null;
  alternativePlans: SolverPlan[];
  infeasibilityReasons: Array<{ periodId: string; reason: string }>;
  searchNodesVisited: number;
  elapsedMs: number;
}

const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string): boolean =>
  aStart < bEnd && bStart < aEnd;

const teacherMatchesSubject = (t: SolverTeacher, subject: string): { exact: boolean; qualified: boolean } => {
  const s = subject.trim().toLowerCase();
  const primary = (t.subject || '').toLowerCase().split(/[,;/]+/).map(x => x.trim()).filter(Boolean);
  const qual = (t.qualification || '').toLowerCase();
  const exact = primary.includes(s);
  const qualified = exact || qual.includes(s);
  return { exact, qualified };
};

export function solveSubstitutionCSP(input: SolverInput): SolverResult {
  const t0 = performance.now();
  const weights = {
    crossDepartment: input.policies.weights?.crossDepartment ?? 15,
    nonPrimarySubject: input.policies.weights?.nonPrimarySubject ?? 25,
    substitutionFairness: input.policies.weights?.substitutionFairness ?? 10,
    consecutiveLoad: input.policies.weights?.consecutiveLoad ?? 20
  };

  const periods = [...input.periodsToCover];
  if (periods.length === 0) {
    return {
      feasible: true,
      optimalPlan: {
        assignments: [],
        objectiveCost: 0,
        softBreakdown: { crossDepartmentPenalty: 0, subjectContinuityPenalty: 0, fairnessPenalty: 0, consecutivePenalty: 0 }
      },
      alternativePlans: [],
      infeasibilityReasons: [],
      searchNodesVisited: 0,
      elapsedMs: performance.now() - t0
    };
  }

  // Precompute static domain of eligible teachers per period
  const domainByPeriod = new Map<string, Array<{ teacher: SolverTeacher; baseCost: number; reasons: string[]; breakdown: { crossDept: number; subj: number; fair: number } }>>();
  const infeasibilityReasons: Array<{ periodId: string; reason: string }> = [];

  for (const p of periods) {
    const preservedTeacher = input.preservedAssignments?.[p.identifier];
    if (preservedTeacher) {
      const t = input.teachers.find(x => x.identifier === preservedTeacher);
      if (t && !input.approvedLeaveTeachers.has(t.identifier)) {
        domainByPeriod.set(p.identifier, [{
          teacher: t,
          baseCost: 0,
          reasons: ['Preserved confirmed assignment'],
          breakdown: { crossDept: 0, subj: 0, fair: 0 }
        }]);
        continue;
      }
    }

    const excluded = new Set(input.excludedByPeriod[p.identifier] ?? []);
    const candidates: Array<{ teacher: SolverTeacher; baseCost: number; reasons: string[]; breakdown: { crossDept: number; subj: number; fair: number } }> = [];
    const rejectCounts = { onLeave: 0, excluded: 0, busy: 0, workload: 0, qualification: 0 };

    for (const t of input.teachers) {
      if (t.identifier === p.teacher) continue;
      if (input.approvedLeaveTeachers.has(t.identifier)) { rejectCounts.onLeave++; continue; }
      if (excluded.has(t.identifier)) { rejectCounts.excluded++; continue; }

      const busyConflict = input.existingCommitments.some(
        c => c.teacher === t.identifier && overlaps(p.start, p.end, c.start, c.end)
      );
      if (busyConflict) { rejectCounts.busy++; continue; }

      const dLoad = input.dailyLoad[t.identifier] ?? 0;
      const wLoad = input.weeklyLoad[t.identifier] ?? 0;
      if (dLoad >= input.policies.maxPeriodsPerDay || wLoad >= input.policies.maxPeriodsPerWeek) {
        rejectCounts.workload++;
        continue;
      }

      const match = teacherMatchesSubject(t, p.subject);
      if (input.policies.requireSubjectQualification && !match.qualified) {
        rejectCounts.qualification++;
        continue;
      }

      const reasons: string[] = [];
      let crossDept = 0;
      let subj = 0;
      const fair = (input.substitutionHistoryCount[t.identifier] ?? 0) * weights.substitutionFairness;

      if (match.exact) {
        reasons.push(`Primary subject match (${p.subject})`);
      } else {
        subj = weights.nonPrimarySubject;
        reasons.push(match.qualified ? 'Qualified secondary match' : 'Cross-subject coverage');
      }

      if (p.department && t.department && p.department.toLowerCase() === t.department.toLowerCase()) {
        reasons.push(`Same department (${t.department})`);
      } else if (p.department) {
        crossDept = weights.crossDepartment;
      }

      if (fair > 0) reasons.push(`Prior substitutions: ${input.substitutionHistoryCount[t.identifier]}`);

      candidates.push({
        teacher: t,
        baseCost: crossDept + subj + fair,
        reasons,
        breakdown: { crossDept, subj, fair }
      });
    }

    if (candidates.length === 0) {
      infeasibilityReasons.push({
        periodId: p.identifier,
        reason: `No eligible teacher for ${p.subject} (${p.class} ${p.section} ${p.start}-${p.end}): ` +
          `onLeave=${rejectCounts.onLeave}, excluded=${rejectCounts.excluded}, busy=${rejectCounts.busy}, workloadLimit=${rejectCounts.workload}, qualification=${rejectCounts.qualification}.`
      });
    } else {
      candidates.sort((a, b) => a.baseCost - b.baseCost);
      domainByPeriod.set(p.identifier, candidates);
    }
  }

  if (infeasibilityReasons.length > 0) {
    return {
      feasible: false,
      optimalPlan: null,
      alternativePlans: [],
      infeasibilityReasons,
      searchNodesVisited: 0,
      elapsedMs: performance.now() - t0
    };
  }

  // MRV variable ordering: periods with smallest domain first
  periods.sort((a, b) => (domainByPeriod.get(a.identifier)?.length ?? 0) - (domainByPeriod.get(b.identifier)?.length ?? 0));

  let nodesVisited = 0;
  const MAX_NODES = 15_000;
  const solutions: SolverPlan[] = [];
  let bestCost = Infinity;

  const assigned: Array<{ period: SolverPeriod; choice: NonNullable<ReturnType<typeof domainByPeriod.get>>[number]; consecPenalty: number }> = [];
  const addedLoad: Record<string, number> = {};

  const backtrack = (idx: number, currentCost: number) => {
    if (nodesVisited >= MAX_NODES) return;
    nodesVisited++;

    // Lower bound pruning once we already have 3 solutions
    if (solutions.length >= 3 && currentCost >= bestCost) return;

    if (idx === periods.length) {
      const assignments: CandidateAssignment[] = assigned.map(a => ({
        periodId: a.period.identifier,
        teacherId: a.choice.teacher.identifier,
        memberId: a.choice.teacher.member,
        teacherName: a.choice.teacher.name,
        cost: a.choice.baseCost + a.consecPenalty,
        reasons: a.choice.reasons
      }));
      const plan: SolverPlan = {
        assignments,
        objectiveCost: currentCost,
        softBreakdown: {
          crossDepartmentPenalty: assigned.reduce((s, a) => s + a.choice.breakdown.crossDept, 0),
          subjectContinuityPenalty: assigned.reduce((s, a) => s + a.choice.breakdown.subj, 0),
          fairnessPenalty: assigned.reduce((s, a) => s + a.choice.breakdown.fair, 0),
          consecutivePenalty: assigned.reduce((s, a) => s + a.consecPenalty, 0)
        }
      };
      solutions.push(plan);
      solutions.sort((a, b) => a.objectiveCost - b.objectiveCost);
      if (solutions.length > 5) solutions.length = 5;
      bestCost = solutions[0].objectiveCost;
      return;
    }

    const p = periods[idx];
    const domain = domainByPeriod.get(p.identifier) ?? [];

    for (const choice of domain) {
      const tid = choice.teacher.identifier;
      const newLoad = (addedLoad[tid] ?? 0) + 1;
      if ((input.dailyLoad[tid] ?? 0) + newLoad > input.policies.maxPeriodsPerDay) continue;
      if ((input.weeklyLoad[tid] ?? 0) + newLoad > input.policies.maxPeriodsPerWeek) continue;

      // Dynamic hard constraint: cannot double-book same teacher at overlapping times in this plan
      const conflictInPlan = assigned.some(
        a => a.choice.teacher.identifier === tid && overlaps(p.start, p.end, a.period.start, a.period.end)
      );
      if (conflictInPlan) continue;

      // Soft constraint: check consecutive load (back-to-back with existing or assigned periods)
      const touchesAdjacent = assigned.some(
        a => a.choice.teacher.identifier === tid && (a.period.end === p.start || p.end === a.period.start)
      ) || input.existingCommitments.some(
        c => c.teacher === tid && (c.end === p.start || p.end === c.start)
      );
      const consecPenalty = touchesAdjacent ? weights.consecutiveLoad : 0;

      addedLoad[tid] = newLoad;
      assigned.push({ period: p, choice, consecPenalty });
      backtrack(idx + 1, currentCost + choice.baseCost + consecPenalty);
      assigned.pop();
      addedLoad[tid] = newLoad - 1;
    }
  };

  backtrack(0, 0);

  if (solutions.length === 0) {
    return {
      feasible: false,
      optimalPlan: null,
      alternativePlans: [],
      infeasibilityReasons: [{
        periodId: periods.map(p => p.identifier).join(','),
        reason: 'Individual domains exist, but joint teacher time/workload constraints leave no globally conflict-free assignment.'
      }],
      searchNodesVisited: nodesVisited,
      elapsedMs: performance.now() - t0
    };
  }

  return {
    feasible: true,
    optimalPlan: solutions[0],
    alternativePlans: solutions.slice(1),
    infeasibilityReasons: [],
    searchNodesVisited: nodesVisited,
    elapsedMs: performance.now() - t0
  };
}

// --- Counterfactual Institutional Impact Simulator ---

export interface SimulationCandidatePlan {
  label: string;
  kind: 'substitution' | 'timetable_change' | 'exam_reschedule' | 'deadline_change' | 'workload_redistribution' | 'resource_change' | 'delegation';
  resolvedProblems: number;
  unresolvedProblems: number;
  changes: Array<{
    periodId?: string;
    teacherId?: string;
    newTeacherId?: string;
    className?: string;
    section?: string;
    room?: string;
    date?: string;
    start?: string;
    end?: string;
    estimatedMinutesDelta?: number;
    requiresApproval?: boolean;
  }>;
}

export interface SimulationMetrics {
  label: string;
  kind: string;
  resolvedProblems: number;
  unresolvedProblems: number;
  hardConstraintViolations: number;
  violationDetails: string[];
  changedScheduleEntries: number;
  affectedTeachersCount: number;
  affectedStudentsEstimate: number;
  workloadChanges: Record<string, number>;
  commitmentConflicts: number;
  resourceConflicts: number;
  studentDeadlineCongestion: number;
  requiredApprovals: number;
  necessaryNotifications: number;
  disruptionScore: number;
  scoreBreakdown: Record<string, number>;
}

export function simulatePlans(
  plans: SimulationCandidatePlan[],
  context: {
    existingCommitments: ExistingCommitment[];
    approvedLeaveTeachers: Set<string>;
    studentCountByClass: Record<string, number>;
    existingDeadlinesByDate: Record<string, number>;
  }
): SimulationMetrics[] {
  return plans.map(plan => {
    const violations: string[] = [];
    const affectedTeachers = new Set<string>();
    const workloadChanges: Record<string, number> = {};
    let affectedStudentsEstimate = 0;
    let commitmentConflicts = 0;
    let resourceConflicts = 0;
    let studentDeadlineCongestion = 0;
    let requiredApprovals = 0;

    for (const ch of plan.changes) {
      if (ch.teacherId) affectedTeachers.add(ch.teacherId);
      if (ch.newTeacherId) {
        affectedTeachers.add(ch.newTeacherId);
        workloadChanges[ch.newTeacherId] = (workloadChanges[ch.newTeacherId] ?? 0) + 1;
        if (context.approvedLeaveTeachers.has(ch.newTeacherId)) {
          violations.push(`Teacher ${ch.newTeacherId} is on approved leave.`);
        }
        if (ch.start && ch.end) {
          const tBusy = context.existingCommitments.some(
            c => c.teacher === ch.newTeacherId && overlaps(ch.start!, ch.end!, c.start, c.end)
          );
          if (tBusy) {
            commitmentConflicts++;
            violations.push(`Teacher ${ch.newTeacherId} has overlapping commitment (${ch.start}-${ch.end}).`);
          }
        }
      }
      if (ch.room && ch.start && ch.end) {
        const rBusy = context.existingCommitments.some(
          c => c.room === ch.room && overlaps(ch.start!, ch.end!, c.start, c.end)
        );
        if (rBusy) {
          resourceConflicts++;
          violations.push(`Room ${ch.room} has overlapping booking (${ch.start}-${ch.end}).`);
        }
      }
      if (ch.className) {
        const key = `${ch.className}:${ch.section ?? ''}`;
        affectedStudentsEstimate += context.studentCountByClass[key] ?? 25;
      }
      if (ch.date) {
        studentDeadlineCongestion += context.existingDeadlinesByDate[ch.date] ?? 0;
      }
      if (ch.requiresApproval) requiredApprovals++;
    }

    const necessaryNotifications = affectedTeachers.size + (affectedStudentsEstimate > 0 ? 1 : 0);
    const scoreBreakdown = {
      unresolvedPenalty: plan.unresolvedProblems * 100,
      hardViolationPenalty: violations.length * 500,
      scheduleChangeCost: plan.changes.length * 10,
      commitmentConflictCost: commitmentConflicts * 40,
      resourceConflictCost: resourceConflicts * 40,
      deadlineCongestionCost: studentDeadlineCongestion * 8,
      approvalOverheadCost: requiredApprovals * 5
    };
    const disruptionScore = Object.values(scoreBreakdown).reduce((a, b) => a + b, 0);

    return {
      label: plan.label,
      kind: plan.kind,
      resolvedProblems: plan.resolvedProblems,
      unresolvedProblems: plan.unresolvedProblems,
      hardConstraintViolations: violations.length,
      violationDetails: violations,
      changedScheduleEntries: plan.changes.length,
      affectedTeachersCount: affectedTeachers.size,
      affectedStudentsEstimate,
      workloadChanges,
      commitmentConflicts,
      resourceConflicts,
      studentDeadlineCongestion,
      requiredApprovals,
      necessaryNotifications,
      disruptionScore,
      scoreBreakdown
    };
  }).sort((a, b) => a.disruptionScore - b.disruptionScore);
}
