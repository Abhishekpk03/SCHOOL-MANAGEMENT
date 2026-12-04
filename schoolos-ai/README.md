# SchoolOS AI

Local prototype for the Agentic AI track. The demo fixture represents Arbor Valley School and the Monday 7 December 2026 timetable.

## Run on Windows

From this folder, use Node.js 26 or newer and run `npm start`. Open [the local workspace](http://127.0.0.1:4317). Run `npm test` to check workflow rules. The default planner and in-app notification simulation require no account or credentials. Records persist in `data/schoolos.db`. To run a fresh scenario without deleting data, set `$env:SCHOOLOS_DB = 'data/second-demo.db'` before starting. Change `PORT` if the default is in use.

## Judge demo

1. Use the Coordinator role and select **Start coverage case**. Submit the example goal and show the evidence tab and six affected periods.
2. Approve version 1. Switch to **Teacher · Rohan Shah** and decline the 09:00 class for 8A.
3. Return to Coordinator and open **Coverage cases**. Version 2 shows Kavya Reddy as the replacement and carries the other five assignments forward. Approve the revision.
4. Accept and verify each class as Coordinator to simulate the school day. Use **Lesson missed** for one period to demonstrate the recovery task. Review the case timeline and closed status.
5. Open **Student support**, create a referral for Ishaan Kulkarni, approve it, and switch to Parent to see the approved message without the internal evidence. Record the follow-up as Coordinator.

## Implementation status

The local app implements the coverage case workflow, lesson handoff and recovery records, staff and timetable views, role-aware demo screens, and the staff-reviewed student support flow. The in-app simulated acknowledgement and family message are synthetic. The fixture timetable and staff records are read-only. The role switch is a demonstration control and does not provide authentication.

The demo uses transactional SQLite because no PostgreSQL service is configured for this workspace. The scope still includes production identity and tenant isolation, PostgreSQL migration, editable school records, real-time timetable integrations, timeout-driven jobs and delivery retries, live messaging, localization and standalone modules described in the original feature backlog. See the [coordination matrix](docs/coordination.md) and [research matrix](docs/research.md).

Optional model routing accepts server environment variables `SCHOOLOS_MODEL_URL`, `SCHOOLOS_MODEL_KEY`, and `SCHOOLOS_MODEL` for a compatible chat completions endpoint. The configured model proposes a validated list of investigation steps. The deterministic solver and the approval and execution system remain in code. This provider path has no configured live credentials in this workspace.

