# SchoolPulse AI verification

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


## Phase 1 staff communication

- Three independent browser sessions, each with a separate school account and cookie, verified principal-created invitation links, two joins, directory discovery, private messages, replies, delivery and read receipts, principal contact, real-time group messages and department-targeted announcements.
- Browser verification also covered PDF upload, visibility on the recipient's device, immediate group removal, missed-message retrieval on reconnect, message persistence across refresh, and the 390 px conversation layout.
- The automated staff test covers authentication, single-use invitations, joining-code approval, role and tenant isolation, real-time event delivery, duplicate prevention, receipt persistence, editing, reactions, bookmarks, private and group access checks, authorized PDF download, and persisted messages, attachments, and events after closing and reopening the server and database.
- External devices and a public HTTPS deployment were not used. Office files use downloads. Live microphone recording was not exercised.
