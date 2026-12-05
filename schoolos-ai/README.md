# SchoolPulse AI

SchoolPulse AI is the in-place redesign of the SchoolOS AI demo for the Agentic AI track. It retains the Node.js, TypeScript and SQLite stack. The app is local-only and uses synthetic school records.

## Start and test

Use Node.js 26 or later. Run these commands from the repository root.

```bash
npm ci
cd schoolos-ai
npm ci
npm start
```

Use `npm run demo` for the standalone setup described below. The Staff and Student links open workspaces on the same server. Outside demo mode, configure a first-principal setup key explicitly. The SchoolPulse sample parent records and ClassWeave Data Hub imports use separate datasets.

| Development account | Mobile or password | Verification code |
|---|---|---|
| Parent · Vikram Shah · Ishaan Kulkarni (`s1`) | `9100000001` | `123456` |
| Parent · Pooja Reddy · Tara Menon (`s2`) | `9100000002` | `123456` |
| Teacher · Rohan Shah | `Pulse-Teacher-26` | |
| Coordinator · Priya Sharma | `Pulse-Coordinator-26` | |
| Principal · Anand Pai | `Pulse-Principal-26` | |

For parent sign-in, select **Parent**. The form fills in the first active demo parent’s registered mobile number. You can also choose another demo account or enter its registered number. Select **Send OTP** to display the development code **123456**, then enter it or select **Use demo code**. Select **Verify OTP** to open the Parent Dashboard. The challenge expires after five minutes and is tied to the selected account and browser.

Demo Parent OTP is available in development mode. Production parent sign-in requires an identity provider. The documented credentials are for the synthetic local workspace. Run `npx tsc --noEmit` and `npm test` in a second terminal while developing.

## Parent portal

The Parent Portal uses the existing SQLite database and student IDs. It reads the current attendance register, assessments, assignments, class timetable, and approved student-support updates. Parent accounts and links are migrated once from the existing demo account registry. A Coordinator or Principal can manage additional links and grant profile and health access in **Family inbox → Parent access**. The parent can then switch children from the header or **Children Overview**.

- **Attendance and academics** show recorded periods, monthly calendars and trends, leave requests and their decisions, assessment history, subject comparisons, and downloadable PDFs.
- **Homework** shows instructions, due dates, materials, submission status, grades, and teacher feedback, with a subject filter. Parents can upload PDF, TXT, PNG, JPEG, or WebP files up to 5 MiB. Each parent sees the notes and files they submitted. Staff can attach materials, download submissions, and grade through **Assignments**.
- **Family inbox** lets staff review leave, meeting, and counselling requests, respond to messages, review feedback, and see time-stamped consent decisions. The Teacher account sees messages directed to it for its existing class.
- **Publishing** in Family inbox supplies exam schedules (including practicals), school events and announcements, date-specific timetable periods and breaks, annual fee charges and recorded payments, transport schedules, authorized health and profile records, notifications, and consent forms. Fee entries use a school year. Exam marks appear under Examinations when their assessment title, subject, and date match the published exam. Publishing a fee payment records a transaction the school has already received.
- **Notifications** are in-app records that can be read and filtered by category. Emergency announcements remain enabled. Parents can review unread replies in Communication.
- **AI Parent Assistant** uses a read-only LangGraph flow with the existing Gemini adapter when available and local routing otherwise. Gemini receives only allowlisted general school vocabulary. The server builds factual answers from the selected child’s scoped records. The staff LangGraph workflows have separate permissions.

The project includes synthetic attendance, assessments, timetable periods, and a homework example. Empty sections need records published by the school. Child profiles use initials as avatars. A payment gateway, verified payment webhook and reconciliation, live GPS, and outbound SMS/email/push are external integrations. The payment adapter contract is defined in `parent-integrations.ts`. The portal resolves balances on the server. Checkout stays unavailable until a real provider is configured. Parent sessions expire after eight hours and are stored in the running process.

## Data and configuration

SQLite stores school records and workflow state in `data/schoolos.db` by default. On first run the seed creates about 24 synthetic students, dated attendance, assessments and an example assignment. Existing coverage and support data are preserved. The school records initialize alongside old workspace state and persist with the first write.

For a fresh demo, choose a new database file rather than deleting an existing one:

```powershell
$env:SCHOOLOS_DB = 'data/fresh-demo.db'
$env:PORT = '4322'
npm start
```

No environment variables are required for the default role chooser. Optional variables include `PORT` (default `4317`), `SCHOOLOS_DB` (default `data/schoolos.db`), and `SCHOOLOS_ORIGIN` for a single explicit frontend origin. Cookies are Secure in production and when the configured origin is HTTPS. To supply custom staff passwords, set `SCHOOLOS_TEACHER_PASSWORD`, `SCHOOLOS_COORDINATOR_PASSWORD`, and `SCHOOLOS_PRINCIPAL_PASSWORD` in server configuration. The built-in staff passwords are disabled in production.

Optional server environment variables are `SCHOOLOS_MODEL_URL` (a compatible chat-completions URL), `SCHOOLOS_MODEL_KEY` and `SCHOOLOS_MODEL`. With a provider configured, the assistant can classify a question into an allowed read-only intent. Replies are still constructed from authorized application records. The provider gets the question and intent labels only. Keep keys server-side and use synthetic data. Without a provider, the assistant labels its rules-based responses. The SchoolPulse demo API is available only when `DEMO_MODE=true`. The institutional parent event endpoint requires a dedicated `PARENT_INTEGRATION_TOKEN` and a matching `SCHOOL_AGENT_SCHOOL_ID`.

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

The local app uses demo sign-in, process-local sessions and synthetic data. Notifications are portal records or coverage simulation. Tests exercise Gemini routing with controlled responses. An in-process SQLite worker runs the agents. Timed reminders and external delivery retries remain separate work. Full intervention lifecycle, independent timetable editing, provider delivery, production identity and multi-school isolation, and real-school database integration remain open. See [verification](docs/verification.md) for checked behavior.

## Multi-agent operations

Sign in as Coordinator or Principal and open **Agent activity**. Existing attendance, academic, support and coverage actions enqueue agent work. **Review room use** and **Check finance records** launch authorized read-only runs. Teachers and parents cannot read run logs or approve a dispatch.

### Standalone localhost setup

Run these commands from the integrated checkout's `schoolos-ai` directory with Node.js 26 or later. Install dependencies once with `npm install` here. The repository root also has development dependencies used by the TypeScript check.

1. If there is no `.env`, copy `.env.example` to `.env`. Paste the Gemini API key after `GEMINI_API_KEY=`.
2. Leave `GEMINI_MODEL=` blank to use `gemini-3.5-flash-lite`, or enter the exact Pro model ID enabled for your key. `npm run gemini:check` sends a synthetic structured request and reports the actual model or provider error. Run `npm run gemini:check -- --list` to list models reported by Gemini. A listed model can still reject generation due to account access or quota. An invalid or unavailable override remains visible as an error.
3. Run `npm run demo` from either the integrated repository root or its `schoolos-ai` directory and open `http://127.0.0.1:4327` unless `PORT` overrides it. A fresh staff database prints a one-time setup code for the first principal in the local terminal. Existing schools use their existing sign-ins. Staff, student, family and local workers run in the same server. Demo mode requires loopback.

The default database is `data/classweave-local-demo.db`. Standalone startup detects an existing temporary `classweave-combined-*.db` configuration and creates an integrity-checked SQLite copy in `data/classweave-local-<digest>.db`. Later starts reuse that permanent file. The original and the existing `.env` are preserved. Explicit non-temporary `SCHOOLOS_DB` paths are used directly. From `schoolos-ai`, use `npm run db:backup -- <new-path>` for a separate copy of the database identified by `SCHOOLOS_DB`. To back up a migrated database, set `SCHOOLOS_DB` in that terminal to the permanent path before running the backup command.

The server shares one Gemini client across the existing graph, Parent Assistant, teacher planner, optional Data Hub schema suggestions, coverage ranking and student plan prioritization. The Data Hub sends allowlisted header terms. Coverage sends candidate workload counts. Student plan prioritization sends coarse evidence signals and task indexes. The validated task text is composed locally. Coverage stays subject to principal review and the substitute's response. A student must approve a study proposal before tasks are added. The local free-form study assistant can route requests into revision, performance and missed-class plans. Requests that need other actions use the existing explicit tools or review screens. The student queue persists provider retries and reports a failed plan after the retry limit. Coverage explicitly records a rule-based ranking in its workflow history when Gemini cannot rank candidates.

Deadline, delegation, and failed delivery checks run against school-scoped records with targeted review messages. The local LangGraph specialist reads the persisted check result and can select only an allowed recommendation. Principal Workflow Activity displays the recommendation, model and queue status. An expired worker lease resumes after restart and retryable provider failures use bounded backoff. Recorded absences, assignment grades and published examination changes queue scoped study proposals in local demo mode. Review outcomes appear at `/staff/api/ops/diagnostics` in a principal session alongside provider status, event counts, operational workflows, study runs and recorded executions. SchoolPulse sample family accounts and imported ClassWeave records are separate datasets.

For demo use, external service access is enabled only with `SCHOOL_AGENT_MODE=external`. Deployments outside demo mode still use their configured integration credentials. `SCHOOL_AGENT_SCHOOL_ID` and `SCHOOL_AGENT_TOKEN` connect the external school feed. `PARENT_INTEGRATION_TOKEN` protects the separately configured parent integration API. The legacy assistant also supports explicitly configured `SCHOOLOS_MODEL_URL`, `SCHOOLOS_MODEL_KEY` and `SCHOOLOS_MODEL`. The standalone mode requires none of those settings. Deployments without demo mode retain the explicit first-principal setup key.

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
| Finance | Uses `finance_inventory` to check source availability. This agent is independent of the parent portal fee ledger. |
| Resource Management | Uses `room_usage` to check overlapping scheduled room use. The project has no separate inventory or booking database. |
| Monitoring and Replanning | Uses `coverage_progress` and `verification_state` to check revisions, acknowledgements, outcomes and escalations. |

Each specialist has an objective, tool allowlist and structured output contract. The graph shares validated tool findings between specialists and stores model summaries as advisory output.

### Lifecycle and persistence

The existing app commits a school action and queues its event together in SQLite. LangGraph observes, routes, runs the relevant agents, prepares a plan or review, executes the permitted workflow step and verifies its state. A decline triggers the existing targeted substitution revision and a new graph run. Official changes continue through human-approved application routes. Agent activity links to pending coverage and support reviews, shows superseded plans, and offers a separate communication approval that records one demo dispatch per run. No external messaging service is connected.

SQLite adds `agent_runs` for unique event IDs, checkpoints, tool and agent logs, evidence handoffs and decision summaries, and `agent_communications` for reviewed demo dispatches. The worker reclaims expired leases. Staff can retry failed runs from the latest checkpoint, up to three attempts total. Gemini attempts timeout after six seconds and eligible errors are retried once. The graph has recursion and run-time limits. The dashboard refreshes automatically and shows the most recent 40 runs.

**Demo:** Start a coverage case and open Agent Activity. Follow the approval back to Coverage Cases, approve the plan and decline the 8A assignment. Return to Agent Activity to show the replan and pending new version. Approve a student support case to try the additional demo communication review.

Provider references: [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output) and [LangGraph workflow documentation](https://docs.langchain.com/oss/javascript/langgraph/thinking-in-langgraph).
