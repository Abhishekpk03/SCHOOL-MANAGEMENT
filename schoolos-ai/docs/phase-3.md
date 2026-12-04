
# Phase 3 — School operations and external agent handoff

## Start

Run npm ci and npm start from schoolos-ai using Node.js 26 or later. Use the real workspace, which is the default. Keep one authoritative server and one SQLite file, set by SCHOOLOS_DB. The existing staff accounts, communication, and Data Hub tables stay in that database. Production rows are never seeded.

On School Home, teachers choose **Open teacher workspace** and principals choose **Open principal operations**. Import teacher, student and recurring timetable records through Data Hub first. Under **Link accounts**, match an invited staff account to its existing teacher identifier. A teacher sees classes assigned by that timetable. The principal can also issue a private, single-use student activation link for an imported student. The student portal is at /student/.

## Shared local network

The default listener is 127.0.0.1. An operator can set BIND_HOST to a specific private network address and STAFF_LAN_ORIGINS to a comma-separated list of private HTTP origins with exact ports. For example, BIND_HOST can be 192.168.1.25 and STAFF_LAN_ORIGINS can be http://192.168.1.25:4317. Set PORT as needed. Use the actual address assigned to the school host. Open that same origin from each school device. Invitations are generated for the origin that accepts those devices. Restrict the firewall rule to the authorized school network. The configured host serves relative frontend/API routes and the authenticated messaging event stream at /staff/api/stream.

Private HTTP is for trusted development networks. For real institutional records, run behind an HTTPS reverse proxy and set STAFF_PUBLIC_ORIGIN to its exact HTTPS origin. Proxy root, /staff, /student and /agent/v1 as authorized. Keep unrelated demo APIs disabled, turn off proxy buffering for the staff stream and allow requests for 5 MB attachments. A separate frontend can use a same-origin reverse proxy for these routes. Cross-origin browser credentials are not enabled. Independent physical laptops and the live LAN bind were not verified in this environment.

## Teacher and principal operations

- Teachers use their imported assignments to view students, subject-specific marks, assignments, personal timetable, attendance and progress. Class and subject checks run server side. Attendance corrections preserve prior and new states in the event feed.
- Teachers can draft, publish, edit, grade or cancel assignments. Publication records the intended class roster. Students sign in independently, see only their own assigned work and can submit text or see released feedback and marks.
- Teachers can submit leave text, upload an original letter or select an authorized staff attachment. Principals can open the letter, use the existing local OCR/text parser, review an external extraction, request dates, approve or reject. Local extraction preserves source text for review. Staff confirm dates rather than using inferred dates automatically.
- With approved leave, principal-manual or external proposals both require principal approval before issuing offers. Acceptance only reserves a period. Principal confirmation rechecks constraints, commits a dated override and queues notices for affected teachers and students. The recurring timetable is unchanged.
- Staff messaging retains authenticated server-sent events. Operational workspaces refresh committed state every 1.7–1.8 seconds, with connection status and offline-safe notices. Notification creation and user acknowledgement are auditable. There is no email or SMS dispatch in Phase 3.
- Availability validation uses approved leave, imported subject qualifications, linked active staff accounts, daily period limit, room/class/teacher overlap, and existing reservations. SCHOOL_MAX_PERIODS defaults to 8. The school timezone comes from Data Hub onboarding, defaulting to Asia/Kolkata. A separate meetings calendar and fine-grained break policy are not integrated.

## Versioned external agent API

Base: /agent/v1. All routes require Authorization: Bearer followed by the school-scoped service token. The operator sets SCHOOL_AGENT_SCHOOL_ID to the ID shown in **Principal Operations → Link accounts** and SCHOOL_AGENT_TOKEN to a high-entropy server-side secret of at least 24 characters. Restart to apply configuration. Keep the token in your service's secret store. A successful authenticated call records contact and status goes stale after two minutes of inactivity. Use a caller timeout (for example, ten seconds) and retry transient network failures with backoff. The service credential is separate from staff/student cookies.

| Method and path | Request | Result and permissions |
|---|---|---|
| GET /events | optional after cursor | Up to 100 unacknowledged events, ordered by seq, plus cursor. |
| POST /ack | ids string array, maximum 100 | Idempotently acknowledges school-owned events. |
| POST /retry-event | id | Increments the persisted retry counter for an unacknowledged event, maximum ten. |
| GET /context | optional date, teacher, class, section | Scoped teachers and qualifications, daily workload and free windows, effective schedules, approved leave, school policies, offers and reservations. Class/section requests include a minimal roster. |
| GET /leave | id | Recorded leave details. |
| GET /leave-letter | id | Authorized original leave attachment bytes. |
| POST /leave-extraction | id, start, end, summary, source | Saves a reviewable result for a pending leave request. Does not approve leave. |
| POST /validate | date, period, teacher, optional changes | Checks a candidate and proposed changes against current data. Returns disruption counts for that period. |
| POST /proposals | proposal JSON below | Stages a school-scoped proposal for principal review. Retries using the same ID and same core proposal are recognized. |
| POST /request-offers | id | Requests principal approval to issue validated offers. |
| POST /request-finalization | id | Requests principal confirmation of the accepted reservation. |
| GET /outcome | id | Proposal, current offer responses, reservation and official override if committed. |
| POST /failure | id, workflow, reason | Records an idempotent failure outcome for a known workflow and notifies the principal. |

Event records expose id, seq, school, actor, type, entity, workflow, workflowId, correlationId, payload, created, retries and status. Persist your own processing state. Acknowledge only after durable handling. If a batch is partially processed, restart from the last confirmed cursor or from zero for pending-only replay. Relevant staff message events contain only restricted source references, never message bodies. The agent has no access to arbitrary files, private chats or raw SQL.

### Proposal shape

The following is a shape example. Replace all identifiers and dates with values returned by the API.

    {
      "id": "unique-client-proposal-id",
      "workflow": "existing-workflow-id",
      "event": "approved-leave-related-event-id",
      "leave": "approved-leave-id",
      "period": "exact-timetable-identifier",
      "date": "YYYY-MM-DD",
      "deadline": "future ISO timestamp",
      "strategy": "ranked",
      "candidates": [
        {"teacher": "teacher-id", "rank": 1, "wave": 1, "reason": "supplied by agent", "evidence": "supplied by agent"}
      ],
      "recipients": ["matching-staff-member-id"],
      "changes": {"room": "204", "start": "10:45", "end": "11:30", "lesson": "Approved handoff"}
    }

Strategies are single, sequential, ranked, and simultaneous. A ranked wave sends only when the previous wave has no active offers. A deadline applies to the whole proposal. Optional changes are subject, room, start, end, lesson, mode and cancelled. A cancellation can be staged without candidates for direct principal approval. A proposal covers one original period and date. Submit separate proposal IDs for multiple periods. Principal-manual resolution supports explicit candidate choice with no automatic selection.

The external agent cannot accept on behalf of teachers, select recipients outside the proposal, publish an override or circumvent principal approval. First acceptance is committed atomically for the school, date and period, and closes competing offers. Declines, expiry and exhaustion generate persisted outcomes. The principal can withdraw pending offers or reservations and require a revised proposal. Notification audiences are calculated from approved operations and the authoritative roster.

## Verification and remaining scope

The automated integration test exercises independent authenticated accounts, imported teacher linking, assignment and submission scope, original-letter controls, external API authentication and proposal validation, simultaneous acceptance, manual approval, sequential decline, expiry, affected-student updates and restart persistence. Staff communication's independent-client and reconnect tests still pass. Browser verification covered the principal and teacher entry points, navigation, disconnected agent state and Data Hub.

No external AI model was implemented or connected. The existing demo agent stack is separate and inactive in real mode. Physical-device testing, live external agent integration, browser cross-origin mode, a meetings calendar, richer timetable override editing after confirmation, and email/SMS delivery remain outside the verified implementation.
