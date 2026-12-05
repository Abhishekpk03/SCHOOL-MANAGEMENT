# SchoolPulse AI verification

## Standalone ClassWeave checkout

Verified on the integrated local checkout with Node.js 26.13.1. This section records the standalone integration checks. The later sections document earlier revisions.

| Check | Result |
| --- | --- |
| `npm run build` and `npm run typecheck` | Passed |
| `npm test` with the optional Chromium student scenario | 44 passed, including scoped attendance and recovery, approval and substitution, institutional/HOD delegation, deadlines, Data Hub and parent flows |
| Full-server loopback Chromium smoke | Passed. Verified entry screens, generated principal setup and authorized diagnostics against an isolated database. |
| `npm run gemini:check` | Passed using the local key and `gemini-3.5-flash-lite`. |
| Live durable finance review | Passed on an isolated demo database. Verified the completed run reported the actual Gemini model and retained the insufficient-records result. |
| Provider errors and offline recovery | Fixture checks cover model 404, retryable 429, denied credentials, study queue survival across restart, targeted notices and review before execution. |
| Database | SQLite backup and integrity check passed. Existing database selection and running server were left in place. |

The current local settings explicitly disable Gemini header suggestions. The Data Hub can still classify locally and request mapping review. The built-in family portal uses its own linked demo accounts. Imported ClassWeave learners require an authorized family integration for live updates outside that demo dataset.


## Browser verification

- Teacher signed in, submitted Class 8A attendance, and opened the student attendance history.
- The school assistant returned a dated teacher timetable and redirected an unrelated programming request.
- Teacher requested leave. Coordinator approved it, opened the generated plan, approved assignments, recorded acknowledgement, verified completion and observed the closed case.
- Coordinator approved an attendance intervention, completed the follow-up task and recorded the outcome. Tara's academic review showed a distinct Science recommendation.
- An assignment was created, a submission was recorded and graded, and the grade appeared in Academics.
- Parent sign-in showed the linked student and excluded another student and the Evidence Center.
- At 390 px the overview fit the viewport without document overflow. No browser error logs were present in the final QA tab.

## Automated verification

`npm test` runs seven tests covering attendance and audited corrections, role-scoped rows, assignment grading, assistant intent and timezone, leave-to-publication, stale and duplicate approvals, targeted replanning after a restart, and escalation without a substitute.

The live model and external message providers were unconfigured. No real school data or deployment was used. The referenced PDF excerpt was present, and no screen recording was found in the workspace or supplied attachment.

## Multi-agent verification

- Browser: coverage approval link, reassignment after a substitute decline, inter-agent evidence handoff, simulated dispatch approval, finance source availability, and agent dashboard layout at 390 px.
- HTTP: invalid substitute edit produced a conflict event without changing the plan, and the Parent account was denied access to agent logs.
- Automated: Gemini REST request and structured result integration, event routing and deduplication, authorized tool use, plan approval and substitute decline, attendance and support, communication review, provider retry and fallback, and recovery from a persisted graph checkpoint after a worker lease expired.
- Gemini was tested against controlled HTTP responses. No live API key, real school data, external communications provider or finance ledger was used.

## Standalone single-key verification

Checkout `classweave/integrated-local` includes the staff, student, and family modules. Start from this checkout with `npm run demo`. The browser opens at `http://127.0.0.1:4327`. Staff Operations → Workflow Activity shows specialist recommendations. Operations overview → Workflow diagnostics shows the configured model, provider state, school event counts, retries, and recorded results.

| Path | Implementation and verification |
|---|---|
| Coverage and timetable | Live Gemini ranked eligible candidates in the HTTP fixture. Deterministic rules rechecked eligibility and conflicts. Tests covered approval, rejection, alternate assignment, published override, restart, and recipient scope. |
| Deadline coordination and HOD delegation | Live Gemini processed deadline and delegation events using the persisted constraint and workload reports. The assignment deadline remained unchanged after advice. A simulated 429 and expired lease exercised recovery. |
| Attendance and student support | Live LangGraph dispatched an attendance entry to Attendance and Student Support. The local school event worker queues a recovery plan for the affected student. Tests covered private retries, acceptance checks, and plan recovery after restart. |
| Academic and study tools | The existing timed and exam workflows provide evidence-backed plans. Local Gemini ranks enumerated study steps. Students review proposed tasks. The assistant can execute an explicitly requested personal timer action through the same validated tool and persists retryable failures. |
| Parent | Mobile browser verified demo OTP, linked child, live Gemini intent routing over scoped records, and denial of staff diagnostics. Tests covered parent notification visibility, school replies, and access revocation. |
| Data Hub | Live Gemini classified synthetic school export headers. The importer validates proposed column mappings and leaves publication to staff. CSV ingestion, OCR, scoped approvals, source polling, and persistence were checked by automated tests. |

`npm run build`, `npm run typecheck`, and `npm test` passed. The suite has 44 tests. Four HTTP fixtures also passed with live Gemini enabled using the existing local key. The newest student timer routing case used a transport fixture for precise quota and recovery assertions.

The live default and current configuration use `gemini-3.5-flash-lite`. Model discovery worked. Generation returned 429 for `gemini-pro-latest` and `gemini-3.1-pro-preview`, and 404 for `gemini-2.5-pro`. Overrides continue to surface their own provider result. The temporary SQLite source and permanent copy both passed integrity checks, with matching school, student, and assignment counts at migration verification. The local key file and original database were preserved.

The integrated app's sample family identities still use the SchoolPulse demo dataset. Imported ClassWeave learners require a verified guardian identity and publishing integration before those records can appear in a family's portal. External SMS, email, payment, and production identity remain separate integrations. Tests check server authorization and representative browser flows. Exhaustive browser interaction, live outbound family messaging, and real production identity are outside the verification performed here.
