# SchoolPulse AI

SchoolPulse AI is the in-place redesign of the SchoolOS AI demo for the Agentic AI track. It retains the Node.js, TypeScript and SQLite stack. Real mode is the default and starts with empty operational datasets. See the [Phase 2 Data Hub guide](docs/data-hub.md).

## Start and test

Requirements: Node.js 26 or later. Install LangGraph and its locked dependencies with `npm ci`.

```powershell
cd 'C:\Users\abhis\OneDrive\Documents\AGENT AI\schoolos-ai'
npm ci
npm start
npm test
```

Open [SchoolPulse AI](http://127.0.0.1:4317). In explicit demo mode, expand **Demo passwords** on the sign-in screen. Demo accounts include Coordinator, Principal, Teacher (Rohan Shah) and Parent (linked to Ishaan Kulkarni). Sign out from Settings to change accounts. The server derives the role from a signed-in session and scopes access on every request.

## Data and configuration

SQLite stores school records and workflow state in `data/schoolos.db` by default. On first run the seed creates about 24 synthetic students, dated attendance, assessments and an example assignment. Existing coverage and support data are preserved. The school records initialize alongside old workspace state and persist with the first write.

For a fresh demo, choose a new database file rather than deleting an existing one:

```powershell
$env:SCHOOLOS_DB = 'data/fresh-demo.db'
$env:PORT = '4322'
npm start
```

Optional server environment variables are `SCHOOLOS_MODEL_URL` (a compatible chat-completions URL), `SCHOOLOS_MODEL_KEY` and `SCHOOLOS_MODEL`. With a provider configured, the assistant can classify a question into an allowed read-only intent. Replies are still constructed from authorized application records. The provider gets the question and intent labels only. Keep keys server-side and use synthetic data. Without a provider, the assistant labels its rules-based responses. Use DEMO_MODE=true with a separate database to run the original operations demo. It is disabled in real mode.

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


## Phase 1 — Internal staff communication

Open the [school dashboard](http://127.0.0.1:4317/), sign in as **Teacher** or **Principal**, and choose **Staff Communication**. The standalone staff entry remains available for invitations and account onboarding only as an alternate entry point. This workspace uses individual Principal and Teacher accounts. Existing demo role sign-ins stay separate and cannot authenticate to communication APIs, files or real-time streams.

### Initial principal setup

Start the server with a private, random value in the process environment variable `STAFF_SETUP_KEY`. For the local session started during implementation, the generated one-time key is in `data/staff-setup-key.txt`. Open **Set up your school**, enter that key, choose the principal email and password, and list the school's actual departments separated by commas. The setup endpoint rejects further setup once a school exists. Keep the setup key private.

From **Invite staff**, generate a link for the teacher's email and optionally assign a department. The link lasts 48 hours and is single-use. Share it privately. Alternatively use a joining code and approve the request from **Staff accounts**. Rotating the code invalidates the previous one. Use Staff accounts to change department, approve or deactivate a teacher, and grant custom group creation.

### Connecting different devices

The default listener is loopback only. For real staff devices, put an HTTPS reverse proxy in front of the server, forward the `/staff` pages and APIs only, and set `STAFF_PUBLIC_ORIGIN` to the public HTTPS origin with no trailing slash. Leave `BIND_HOST` at its default when the proxy is on the same host. Disable buffering for `/staff/api/stream` and permit requests up to 12 MB. Invite links use the configured origin and cookies use the Secure attribute. The broader demonstration site has separate demo credentials and should remain local. A public HTTPS deployment has not been configured here.

### Messaging and retention

- Conversations support direct messages, custom groups, department groups created from setup, and principal-only school and departmental announcement channels. The default committees begin with the principal and can be populated from the directory.
- Authenticated server-sent events notify members of changes. Reconnecting clients fetch current history and unread totals from SQLite. Delivery is recorded when a recipient's client fetches a message, and read is recorded when the conversation is visible. Group receipts show recipient counts.
- The workspace supports replies, edits, soft deletion with audit history, authorized forwarding, reactions, bookmarks, pinned items, message search, group mentions, muting, archiving, and in-app notifications.
- Attachments up to 8 MB each are stored in SQLite with their metadata and membership checked on every access. PDF, CSV, images and audio can be previewed using browser support. Office files are downloadable and open in the user's document app. Microphone recording uses the browser's MediaRecorder and requires a permitted microphone on localhost or HTTPS.
- Group removal revokes access to current and old messages and files immediately. Re-adding someone restores group history. An account that is deactivated loses its sessions. Already downloaded copies are outside the application's control.
- Conversation events and audit records include source references and visibility. Future AI permission defaults off, and Phase 1 does not send staff material to the existing agents. The operating model is a single app process with a local SQLite database. For an external rollout, configure HTTPS, backups and file scanning appropriate to the school.

Run `npm test` for the automated staff HTTP and real-time workflow, including a real SQLite close and reopen. See [verification](docs/verification.md) for browser coverage.

## Phase 3 school operations

See [Teacher Workspace, LAN setup, and external agent API](docs/phase-3.md).
