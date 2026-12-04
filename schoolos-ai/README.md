# SchoolPulse AI

SchoolPulse AI is the in-place redesign of the SchoolOS AI demo for the Agentic AI track. It retains the Node.js, TypeScript and SQLite stack. The app is local-only and uses synthetic school records.

## Start and test

Requirements: Node.js 26 or later. Install LangGraph and its locked dependencies with `npm ci`.

```powershell
cd 'C:\Users\abhis\OneDrive\Documents\AGENT AI\schoolos-ai'
npm ci
npm start
npm test
```

Open [SchoolPulse AI](http://127.0.0.1:4317). Expand **Demo passwords** on the sign-in screen. Demo accounts include Coordinator, Principal, Teacher (Rohan Shah) and Parent (linked to Ishaan Kulkarni). Sign out from Settings to change accounts. The server derives the role from a signed-in session and scopes access on every request.

## Data and configuration

SQLite stores school records and workflow state in `data/schoolos.db` by default. On first run the seed creates about 24 synthetic students, dated attendance, assessments and an example assignment. Existing coverage and support data are preserved. The school records initialize alongside old workspace state and persist with the first write.

For a fresh demo, choose a new database file rather than deleting an existing one:

```powershell
$env:SCHOOLOS_DB = 'data/fresh-demo.db'
$env:PORT = '4322'
npm start
```

Optional server environment variables are `SCHOOLOS_MODEL_URL` (a compatible chat-completions URL), `SCHOOLOS_MODEL_KEY` and `SCHOOLOS_MODEL`. With a provider configured, the assistant can classify a question into an allowed read-only intent. Replies are still constructed from authorized application records. The provider gets the question and intent labels only. Keep keys server-side and use synthetic data. Without a provider, the assistant labels its rules-based responses. Set `DEMO_MODE=false` only after implementing a real repository and identity provider. The demo currently stops on that setting to avoid mixing data.

## Judge demo

1. **Attendance.** Sign in as Teacher and open Attendance. Mark Ishaan absent and submit. Open Students → Ishaan Kulkarni to see the entry. As Coordinator, open the attendance trend, Evidence Center, Student Support and Activity Timeline. For a correction, change a saved entry and provide the reason to retain the audit trail.
2. **Assistant.** As Teacher, open **Ask SchoolPulse** and ask “What is my timetable tomorrow?”, “How do I mark attendance?”, and “Write a Python program to sort an array.” The first two use the scheduling data and app guidance. The final request receives the scope response.
3. **Leave and coverage.** As Teacher, request leave. As Coordinator, approve it in Staff & Leave. Open the generated Coverage Case, review and approve the proposal, then open Timetable on the request date. The demo coordinator can record the substitute response and explicitly verify the class outcome. For a decline-and-replan demo, start the seeded six-period coverage scenario before approving other leave for the same date.
4. **Student support.** As Coordinator open an attendance review for Ishaan and an academic review for Tara. Compare the recommendations, approve one plan, complete the follow-up task and save the outcome. Sign in as Parent to view the linked child's approved message and records.
5. **Assignment.** Post classwork, record a submission for a student in the class and save a grade. Open Academics to see the linked result.

## Main files and current scope

- `server.ts` handles sessions, authorized workspaces, read-only assistant queries and transactional persistence.
- `school.ts` defines demo records, attendance and academic workflows, event history, review rules and scoped data views.
- `workflow.ts` retains coverage scoring, approval, acknowledgement, replanning and verification.
- `public/app.js`, `public/school.js` and `public/style.css` implement the dashboard and operational screens.
- `workflow.test.ts` and `school.test.ts` cover core workflow and authorization rules.

The browser uses demo sign-in, local sessions and synthetic data. Notifications are local workspace records or coverage simulation, with no email/SMS delivery. No live model credentials were configured during testing. An in-process SQLite worker runs the agents. Timed reminders and external delivery retries remain separate work. Full intervention lifecycle, independent timetable editing, provider delivery, production identity and multi-school isolation, and real-school database integration remain open. See [verification](docs/verification.md) for checked behavior.

## Multi-agent operations

Sign in as Coordinator or Principal and open **Agent activity**. Existing attendance, academic, support and coverage actions enqueue agent work. **Review room use** and **Check finance records** launch authorized read-only runs. Teachers and parents cannot read run logs or approve a dispatch.

### Gemini setup

Set the server process environment variable `GEMINI_API_KEY` to your Google Gemini API key, then restart with `npm start`. Optionally set `GEMINI_MODEL` to change the default model, `gemini-2.5-flash`. Keep the key in server-side configuration. The existing Copilot provider configuration remains independent.

Gemini receives a normalized event type and role-scoped evidence reduced to counts, booleans and statuses. The payload excludes student/staff names, free-text case notes, record IDs and message bodies. An absent key, unavailable API or invalid structured response activates a labelled deterministic fallback. Live Google credentials were unavailable during verification. The provider integration is tested with controlled HTTP responses.

### Agents and tools

| Agent | Objective and permitted tools |
|---|---|
| Master Orchestrator | Selects relevant specialists from the event allowlist. Uses `event_scope`. |
| Attendance | Summarizes attendance evidence using `attendance_summary`. |
| Teacher Management | Reads leave status and checks qualified, available substitutes using `eligible_substitutes` and the existing solver. |
| Timetable | Checks proposed assignments for clashes and eligibility using `timetable_check`. |
| Academic | Uses `academic_summary` for authorized grade and assignment aggregates. |
| Student Support | Uses `support_evidence` to review attendance and academic signals. |
| Communication | Uses `communication_status` to review draft and dispatch state. Staff review the original draft before simulated dispatch. |
| Finance | Uses `finance_inventory` to check source availability. The project has no finance ledger. |
| Resource Management | Uses `room_usage` to check overlapping scheduled room use. The project has no separate inventory or booking database. |
| Monitoring and Replanning | Uses `coverage_progress` and `verification_state` to check revisions, acknowledgements, outcomes and escalations. |

Each specialist has an objective, tool allowlist and structured output contract. The graph shares validated tool findings between specialists and stores model summaries as advisory output.

### Lifecycle and persistence

The existing app commits a school action and queues its event together in SQLite. LangGraph observes, routes, runs the relevant agents, prepares a plan or review, executes the permitted workflow step and verifies its state. A decline triggers the existing targeted substitution revision and a new graph run. Official changes continue through human-approved application routes. Agent activity links to pending coverage and support reviews, shows superseded plans, and offers a separate communication approval that records one demo dispatch per run. No external messaging service is connected.

SQLite adds `agent_runs` for unique event IDs, checkpoints, tool and agent logs, evidence handoffs and decision summaries, and `agent_communications` for reviewed demo dispatches. The worker reclaims expired leases. Staff can retry failed runs from the latest checkpoint, up to three attempts total. Gemini attempts timeout after six seconds and eligible errors are retried once. The graph has recursion and run-time limits. The dashboard refreshes automatically and shows the most recent 40 runs.

**Demo:** Start a coverage case and open Agent Activity. Follow the approval back to Coverage Cases, approve the plan and decline the 8A assignment. Return to Agent Activity to show the replan and pending new version. Approve a student support case to try the additional demo communication review.

Provider references: [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output) and [LangGraph workflow documentation](https://docs.langchain.com/oss/javascript/langgraph/thinking-in-langgraph).
