
# Phase 2 — Universal Data Hub

Open the school dashboard, sign in with an individual staff account, and use the choices on **School home**. Upload and manual entry, authorized sources, school datasets, and public data open directly from this page. Staff Communication remains a separate choice in the same workspace. The server defaults to real mode and leaves operational tables empty until authorized records are imported. The original demo is available with DEMO_MODE=true and a separate database. The running local workspace retains the previously configured SQLite file and its existing staff accounts and conversations.

## Workflow

1. Use **Readiness** to save the school profile and see which datasets are missing.
2. Use **Intake** to upload up to 20 files together or stage a manual record. Each upload can be at most 8 MB. The background worker analyzes the sources without requiring a dataset choice.
3. Inspect the original and extraction. Principals can correct a mapping and save it for later files with the same header layout. Unclear tables stay staged. Select multiple files in the inbox, preview the batch, and approve valid records. Identity matching uses exact identifiers, including leading zeros. Defaults preserve conflicting verified values unless the principal explicitly authorizes replacement.
4. Use **Datasets** to view the approved operational tables, export CSV or archive records. To edit a record, stage the revised values with the same identifier, review the conflict and authorize the replacement. **Knowledge** searches extracted text. **History** shows import outcomes and public reference data.
5. Principals can choose **Add to Data Hub** on supported attachments in staff conversations they belong to. The original attachment permission is checked again on retrieval. Teachers can contribute files and manual entries. Approval and operational dataset access are principal-only in this phase.

## Supported processing

- SheetJS parses CSV, XLS and XLSX, including multiple worksheets, separate recognized table headers, cached formatted values and row provenance. Source formulas are never executed.
- PDF.js extracts digital PDF text. Local Tesseract with bundled English data reads images and renders textless PDF pages for OCR. Mammoth extracts DOCX text and tables. TXT and supported HTML are searchable. JSON supports flat record arrays. Files without a reliable mapping remain available for manual review or transcription.
- Approved rows populate separate relational student, teacher, attendance, marks, timetable, fee, resource and academic planning tables. Classes and subjects are related where applicable. Raw values, approved values and source locations are recorded in history. Existing legacy demo screens have not been migrated to these tables.
- Optional HUB_GEMINI_SCHEMA=true plus a server-side GEMINI_API_KEY enables schema suggestions for ambiguous headers. Only allowlisted general header vocabulary and positions are sent. Raw source cells, documents and student names stay local. Model suggestions require confirmation. A live Gemini key was not used in verification.

## External synchronization

Set HUB_SOURCE_HOSTS to a comma-separated list of administrator-approved HTTPS hostnames and restart the server. Sources accepts authorized CSV, Excel, flat JSON, PDF and structured HTML endpoints. For bearer authentication, configure a server environment variable with a name starting with HUB_SOURCE_TOKEN_ and enter only its variable name in Sources. The token is read server-side. The connector applies hostname restrictions, DNS pinning, response-size and time limits, and rejects redirects, embedded credentials and private IPv4 destinations.

Polling runs with the browser closed and uses ETag, Last-Modified and checksums to detect and deduplicate changes. New or changed records enter intake for approval. External institutional polling was verified through controlled transport responses; live institutional credentials were not supplied. The official public reference was retrieved live.

## Actual public acquisition

**Primary school enrollment (% gross), India, SE.PRM.ENRR.** Publisher: UNESCO Institute for Statistics, distributed by World Bank World Development Indicators. Geographic coverage: India, national aggregate. Fields stored: indicator, country, observation year, numeric percentage, retrieval timestamp and source URL. Public access, no credentials. The provider lists CC BY 4.0. The connector retrieved and validated 52 numeric annual observations spanning 1971–2025. Country-level coverage and revisions depend on the provider. Missing years remain missing, and none of these observations are institutional or individual records. [Official indicator and license](https://data.worldbank.org/indicator/SE.PRM.ENRR?locations=IN) · [Official API](https://api.worldbank.org/v2/country/IND/indicator/SE.PRM.ENRR?format=json&per_page=100)

[UDISE+](https://udiseplus.gov.in/) was reviewed as an official Indian education source. Institution-level records were not acquired because authenticated exports and access entitlement were not supplied.

## Remaining scope

OAuth, SFTP, webhooks, deep API pagination, arbitrary portal discovery, and private-network data connectors are not implemented. Complex handwritten registers, perspective correction, and reliable scanned table reconstruction need further work. File archive is supported. Production antivirus scanning, retention automation, backups, restore procedures and external deployment still require setup.

## Verification

The browser verified empty readiness, a batched mixed workbook and policy upload, four approved records across four separate datasets, preservation of a zero-padded identifier, searchable knowledge, and the real World Bank import. Automated tests verified cross-file references, ambiguous headers, conflicting revisions, original-file persistence after restart, scheduled sync and deduplication, printed image OCR, and URL validation. Run npm test to repeat the full suite.
