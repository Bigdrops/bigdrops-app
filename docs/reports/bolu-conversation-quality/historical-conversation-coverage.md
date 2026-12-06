# Historical Conversation Coverage — Bolu AI Conversation Audit

**Status: Partially completed — database access blocked by RLS authentication requirement.**

## 1. Inspection Summary

The following repository evidence was inspected for this audit:

| Source | Location | Finding |
|--------|----------|---------|
| Root AGENTS.md | `AGENTS.md` | Repository governance; read-only investigation confirmed |
| Bolu conversation persistence migration | `supabase/migrations/20261114180000_bolu_conversation_persistence.sql` | Defines `public.bolu_conversations` and `public.bolu_messages` |
| Bolu retention migration | `supabase/migrations/20261116120000_bolu_conversation_retention.sql` | 10-active cap, 48-hour grace, scheduled cleanup |
| Bolu usage ledger migration | `supabase/migrations/20261115170000_bolu_usage_ledger.sql` | `public.app_ai_usage_ledger`, client access denied |
| Bolu system prompt | `src/lib/ai-assistant/bolu-prompt.ts` | Conversational core + document operation instructions |
| Bolu context assembly | `src/lib/ai-assistant/bolu-context.ts` | Page context, module detection, suggestions |
| Bolu capabilities / intent | `src/lib/ai-assistant/bolu-capabilities.ts` | Intent matching, write-context classification |
| Bolu data access | `src/lib/ai-assistant/bolu-data.ts` | Search/read invoices, quotations, clients; no conversation listing |
| Bolu runtime | `src/lib/ai-assistant/bolu-runtime.ts` | Submit → provider → proposal → Gate 1 → Gate 2 flow |
| Bolu reducer | `src/lib/ai-assistant/bolu-reducer.ts` | Conversation state machine, MAX_MESSAGES=24 |
| Bolu transport | `src/lib/ai-assistant/bolu-transport.ts` | SSE stream to `/api/bolu-chat` |
| Bolu chat API | `api/bolu-chat.ts` | Server-side provider invocation, usage logging |
| Bolu provider config | `src/lib/ai-assistant/bolu-provider.ts` | OpenRouter/AMD, mock mode, MAX_TOTAL_LENGTH=64000 |

## 2. Database Schema — Conversation Persistence

### `public.bolu_conversations`

| Column | Type | Notes |
|--------|------|-------|
| `id` | uuid PK | `gen_random_uuid()` |
| `tenant_id` | uuid FK → `public.entities(id)` | Tenant isolation, ON DELETE CASCADE |
| `user_id` | uuid FK → `auth.users(id)` | Conversation owner, ON DELETE CASCADE |
| `title` | text | Default 'New Conversation' |
| `module` | text | Default 'dashboard' |
| `origin_record_id` | uuid | Optional linked business record |
| `status` | text | `active` \| `archived` \| `deleted` (CHECK constraint) |
| `last_message_at` | timestamptz | Updated on message insert/update |
| `metadata` | jsonb | Default `{}` |
| `created_at`, `updated_at` | timestamptz | Auto-managed |

Indexes: `(tenant_id, user_id, last_message_at DESC)`, `(tenant_id, origin_record_id)` (partial), `(tenant_id, status)`.

### `public.bolu_messages`

| Column | Type | Notes |
|--------|------|-------|
| `id` | uuid PK | `gen_random_uuid()` |
| `conversation_id` | uuid FK → `bolu_conversations(id)` | ON DELETE CASCADE |
| `tenant_id` | uuid FK → `public.entities(id)` | Tenant isolation |
| `sender_id` | uuid FK → `auth.users(id)` | ON DELETE SET NULL |
| `role` | text | `user` \| `assistant` \| `system` (CHECK) |
| `content` | text | Default `''` |
| `status` | text | `streaming` \| `completed` \| `failed` \| `stopped` (CHECK) |
| `proposal_payload` | jsonb | Gate 1/2 structured operation envelopes |
| `records_payload` | jsonb | Verified business records surfaced with answers |
| `metadata` | jsonb | Default `{}` |
| `created_at`, `updated_at` | timestamptz | Auto-managed |

Indexes: `(conversation_id, created_at ASC)`, `(tenant_id, created_at DESC)`, `(conversation_id)` partial where `proposal_payload IS NOT NULL`.

### RLS Policies

Both tables have RLS enabled. All policies require `auth.uid()` to match `user_id` AND workspace membership via `public.is_workspace_member()`. No unauthenticated or service-role-bypass read path is exposed to clients. The `service_role` has full grants but must not be used for this audit per instructions.

### Retention

- Global 10-active-conversation cap per user (all workspaces)
- 11th insert evicts oldest active conversation into a 48-hour grace period (`scheduled_deletion_at`)
- `restore_bolu_conversation(uuid)` RPC can restore within grace period
- `cleanup_expired_bolu_conversations()` deletes expired archived conversations (hourly pg_cron)

## 3. Database Access Attempt

A read-only query was attempted against `https://xqlpekpkbszpdgtuwybh.supabase.co/rest/v1/bolu_conversations` using the project's published anon key.

**Result: HTTP 401 Unauthorized.**

The RLS policies require an authenticated user JWT (`auth.uid() = user_id`). No authenticated session is available in this environment. Therefore:

- No conversation rows can be listed, counted, or paginated.
- No message rows can be retrieved.
- No usage ledger rows can be read (client access explicitly denied: `USING (false)`).
- Earliest/latest records, monthly coverage, tenant distribution, incomplete/abandoned conversations, message distributions, and correction/repeated-question identification are all **unavailable**.

## 4. Missing Prerequisites

To complete the historical conversation extraction (requirements 1–10 of the audit task), the following are required:

1. **An authenticated Supabase user session** (JWT for a real `auth.users.id`) with workspace membership in at least one `public.entities` row.
2. **Read access to `public.bolu_conversations` and `public.bolu_messages`** via that session (RLS will then permit the user's own conversations only).
3. **Read access to `public.app_ai_usage_ledger`** — currently denied to all client roles; requires `service_role` or the `app_ai_usage_summary` SECURITY DEFINER function, neither of which may be used without explicit authorization.

Without these, historical coverage cannot be established and no conversation can be reconstructed or evaluated.

## 5. Classification

**Result: Blocked for historical data extraction.** The repository schema, code, and migration evidence are fully documented above, but zero historical conversations or messages are available for evaluation.
