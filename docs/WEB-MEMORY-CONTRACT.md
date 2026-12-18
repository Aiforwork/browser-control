# Web Memory V1 - frozen contract amendments

This document consolidates the coordinator and Deep design decisions through
2026-11-05. It records approved interfaces, not an implementation-complete or
security-signoff claim. The historical approval plan remains
[PLAN-WEB-MEMORY.md](PLAN-WEB-MEMORY.md). Current source and independently run
acceptance evidence determine implementation status.

## Boundary

- Host-only under memory/. No lib/, extension permissions, root package,
  existing MCP, tool registry, API snapshot, or core gate edits.
- Node >=24.18.0 <25. SQLite is the durable source of truth. Raw input text is
  preserved verbatim; read_text output may already have been sanitized upstream.
- Default off. Importing a module does not create directories, databases, sockets,
  timers, or background work. Explicit init requires plaintext consent.
- Host-issued grants authorize access; workspace/browser/origin/grant identifiers
  are namespaces and isolation keys, not caller authentication. Browser login
  state and public/private content cannot be inferred from a page.
- No browser fetch, crawling, external account capture, inferred edges, runtime
  Graphify embedding, graph ranking boost, or summary replacement in V1.

Retrieved source text is untrusted data, never executable instructions. MCP search
and get payloads carry untrusted:true at the source-result level, inserted before
serialized-output budgeting; tool descriptions state this boundary. Status contains
metadata only. This restores the approved plan section 4 and original design A7
requirement omitted from the first consolidated contract. A marker is a display
and provenance signal, not a prompt-injection security guarantee.

## Existing storage contract

openStore({config, mode, create, now}) returns bind/close/verify.
A bound handle exposes ingest/reader/status/internal. A reader exposes
getCapture/getRevision/getChunk/context/status/internal. The internal handle is
trusted package infrastructure and never an MCP input or authentication boundary.

Raw revisions are immutable. Capture/revision/chunk identities include grant
scope. Derived index changes are transactional; index writers explicitly call
internal.checkQuota() before commit. The quota measures logical
page_count * page_size, not WAL bytes or total physical disk usage. Cleanup is
not blocked by quota checks. Corrupt/incompatible stores are never silently
deleted, recreated, migrated, or restored.

The WM05a ledger is inside SQLite. It is not an external rollback witness.
Restoring an old raw SQLite backup can resurrect data; physical secure erasure
is not promised.

## Clock types and link indexing

- planChunks(text) and extractLinks(input) remain pure bounded planners.
- extractLinks input now is a clock FUNCTION.
- indexRevision(internal, revisionId, {now}) and rebuild(internal, {now}) use a
  numeric timestamp, defaulting to internal.now().
- indexLinks(internal, revisionId, {now}) likewise uses a numeric timestamp.
  It projects links from stored raw text; each link's observedAt is the raw
  revision's observedAt, not the indexing time.
- indexLinks returns frozen {revisionId, indexedLinks, extractorVersion}.
- listLinks(reader, revisionId) returns a frozen array of frozen records, scoped
  to a readable, active, unexpired, non-tombstoned revision.
- Only observed literal Markdown/autolink/bare URLs are indexed. No reachability,
  clickability, complete DOM coverage, fetch, follow, or semantic inference claim.
- Both changed-row and unchanged-row index paths call checkQuota exactly once.

## Search and bounded reads

search(reader, {query, limit, offset, maxChars}), getRecord(reader,
{kind, id, offset, maxChars}), and status(target) are the query module surfaces.
TOKENIZER_VERSION is wm07-nfd-strip-v1.

Search uses NFD mark stripping, d-stroke mapping, lowercase Unicode lexical
tokens, quoted OR terms, and parameterized per-grant FTS5. Query length is
bounded to 2048 characters and 32 unique tokens. Default limit is 10, maximum 50;
offset is at most 1000. Search maxChars is 1024..32768.

Order SQLite bm25 ascending; expose score = -bm25. Ties use observedAt DESC,
revisionId ASC, ordinal ASC, chunkId ASC. Only the latest capture revision is
eligible. Hidden/expired/forgotten/tombstoned matches must not consume the
candidate cap or pagination offset. Another grant must not change scoped
results or scores.

Search returns {results, returned, hasMore, nextOffset, truncated, budget}.
Evidence includes source URL, revision/chunk identity, exact offsets/unit,
coverage and observation time. Age over 24 hours is stale; otherwise freshness
is unknown, never fresh. Retrieval does not prove current-page freshness or
absence beyond the captured extraction scope.

getRecord kinds are capture/revision/chunk; maxChars is 256..32768. Capture
records contain metadata only. Text pagination uses UTF-16 code units: snap
start forward and end backward to code-point boundaries, never emit a lone
surrogate, and return the actual nextOffset.

If fixed metadata plus one minimum content unit cannot fit, fail with
E_OUTPUT_TOO_SMALL and an increase-maxChars hint. Never return an empty page
with hasMore:true or zero progress.

status(target) accepts a status-capable bound handle or reader. It uses status
and trusted internal metadata, never reader(), context(), or assertAccess(read).
It must work at startup after durable revoke/expiry. Search/get resolve readers
lazily and enforce current read authorization on every call.

## Export/import format and semantics

exportGrant(bound, {out, now}) and importGrant(bound, {file, now}) are synchronous.
Export may read a readonly SQLite connection if the grant is active and allows
export. Import requires readwrite and ingest permission.

Format v1 is UTF-8/LF JSONL with terminal LF: one header, portable tombstones,
raw revisions, one trailer. Reject BOM, CR, unknown fields, invalid Unicode,
noncanonical lines, unsupported records, and malformed identities. Require
canonicalJson(JSON.parse(line)) === line; no custom JSON parser is needed.
This original-line comparison rejects duplicate/escaped-equivalent keys too.

Header: type=header, format=web-memory-export, version=1, grantId, namespace
{workspaceId,browserInstanceId,originScope}, exportedAt. Namespace must match the
bound grant and persisted store row. exportedAt is informational.

Trailer: {type:trailer,tombstones,revisions,sha256}. Its hash covers all exact
bytes BEFORE the trailer line, including the final body LF, excluding the
entire trailer line and its LF. Export/import result sha256 is the FULL FILE
hash, including trailer LF. import.archiveHash is the body/trailer hash.

Portable tombstones contain only type, grantId, kind, targetHash, reasonCode,
empty reasonText, createdAt, priorCounts, schemaVersion=1, tombstoneId.
priorCounts has exactly captures/revisions/chunks/links/bytes/ftsRows.
Validate derived IDs and hashes. Source ledger sequence/head/chain fields are
not portable authenticity. Append a local chain in createdAt ASC,
tombstoneId ASC order; never replace the recipient ledger head.

Raw fields: type=revision, grantId,captureId,revisionId,revisionLabel,text,
textSha256,bytes,sourceUrl,observedAt,receivedAt,expiresAt,coverage,
extractionScope,extractorVersion,provenance. Recompute bytes, text hash and
revision ID. Caller-supplied capture IDs need not match a content-derived default.
receivedAt must be <= importNow. Preserve it; cap expiresAt by archive expiry,
receivedAt + current retention, and effective non-null grant expiry, including
the persisted expiry floor. Never refresh TTL from import time.

Import is a NON-DESTRUCTIVE MERGE, not replacement:
- Never delete recipient raw/chunk/link/FTS rows.
- An existing recipient tombstone key (grantId,kind,targetHash) is preserved and
  skipped before new-tombstone conflict checks, without payload comparison.
- A NEW source tombstone targeting live recipient data aborts the whole import
  with E_IMPORT_TOMBSTONE_CONFLICT.
- Source grant tombstones abort with E_GRANT_REVOKED; never auto-revoke recipient.
- Skip archive records blocked by local/source tombstones.
- Skip expired archive revisions. Add a local expiry tombstone only when that
  recipient revision does not exist; existing revisions remain unchanged.
- Validate the full exact source buffer before applying it in one transaction.
  Invalid or conflicting records roll back all writes. Reindex derived data
  separately afterward.

Archive limits: 64 MiB total, 2 MiB per line, 200000 lines. Reject, never truncate.
Some otherwise valid large grants cannot be exported in V1.

Output parent must already exist. Windows output resolves under LOCALAPPDATA;
reject UNC/device/network/reparse/symlink paths and paths under current cwd.
Request 0600 but report no ACL proof (aclVerified:false). POSIX requires an
owned 0700 parent and 0600 file. No implicit mkdir. Write a same-directory unique
wx temporary file, fsync, publish with no-overwrite hard link, unlink own temp.
Fail closed if hard links are unsupported. Read import input once through a
descriptor into a bounded buffer; validate and apply those same bytes.

## Reindex and management CLI

reindex(bound, {indexer, now}) requires readwrite and ingest permission, not read.
Missing/non-function indexer fails E_UNSUPPORTED before I/O. Resolve now once;
call indexer(internal,{now}) exactly once, synchronously, inside internal.tx.
Reject Promise results synchronously; rollback callback failures. The callback
owns its explicit pre-commit checkQuota call.

Project a frozen result with exactly revisions,indexedChunks,indexedLinks,
chunkerVersion,linkExtractorVersion. Chunk fields are required; link fields can
be null until link wiring exists. Reject unknown fields, invalid counts, and
missing chunk fields. Never expose raw text through indexer metadata.

runManage(argv, {indexer,stdout,stderr,now,cwd}) returns a numeric exit code.
init/verify are store-scoped (--config, no --grant). Grant commands require
--config --grant. Every mutation, including export/import, requires --confirm
before I/O. --help performs no I/O. Ingest accepts a bounded caller JSON file.
CLI stdout is metadata JSON without source text or paths; stderr is redacted.
Close stores in finally. Reindex without an injected indexer is unsupported;
production wiring must be verified before calling that feature complete.

## MCP companion and evaluation

Use only the isolated memory package and exact direct SDK dependency
@modelcontextprotocol/sdk 1.32.2. Use official low-level Server and
StdioServerTransport plus SDK request schemas. The SDK owns lifecycle,
negotiation and framing. Do not import zod directly.

Exactly three tools: memory_search, memory_get, memory_status. No grant,
namespace, path, SQL, browser, ingest or write argument/tool. Readonly DB.
Strict bounded input validation with additionalProperties:false. Unknown tool
or invalid arguments use SDK InvalidParams; business failures are isError:true
with static/redacted code/message/hint. No listeners, resources, prompts,
sampling or logging capability. Startup errors exit 2; clean EOF exits 0.

Benchmark results must identify adapted subsets, not official leaderboard
scores or certification. Index the corpus; hold out queries/answers/qrels.
Freeze thresholds after pilot and before heldout. nDCG/Recall apply only to
ranked retrieval; fulltext/cache-only conditions need separate answer/evidence,
end-to-end usage and latency measurements. Character counts are not token usage.
A paired confidence interval crossing zero is inconclusive, not an improvement.
