# Bolu Remediation Roadmap

**Status: Recommendations only. No code changes were made as part of this audit (read-only investigation).**

## 1. Prioritised Recommendations

| Priority | ID | Recommendation | Addresses root cause | Effort | Risk |
|----------|-----|----------------|---------------------|--------|------|
| P0 | R1 | Persist each Bolu turn (user + assistant) to `public.bolu_messages` on submit/result; load history on `open()`/`REOPEN`. | Hypothesis 1 (no persistence → context loss on reload) | Medium | Medium |
| P0 | R2 | Add price-role classification (total vs. component vs. deposit) to commercial evidence pre-processing; inject into `contextFacts`. | Hypothesis 3 (regex-only intent → Tecco regression) | Medium | Medium |
| P1 | R3 | Implement conversation summarization or key-fact retention (client ID, document ID, agreed prices) re-injected on each turn beyond the 24-message cap. | Hypothesis 2 (24-message cap → early context forgotten) | Low | Low |
| P1 | R4 | Extend document-operation detection window or retain a persistent `hasActiveDraft` flag until Gate 1/Gate 2 resolution. | Hypothesis 4 (narrow marker window → corrections as new documents) | Low | Low |
| P1 | R5 | Add post-first-token stream buffering with retry/regenerate option on provider mid-stream failure. | Hypothesis 5 (pre-first-token failover only) | Medium | Medium |
| P2 | R6 | Evaluate whether the two-gate flow can be collapsed for simple document creation (single confirmation for low-risk documents). | Task friction/abandonment risk | Medium | Medium |
| P2 | R7 | Add Bolu conversation evaluation tests to `src/tests/` covering intent recognition, clarification discipline, and correction handling. | No evaluation coverage exists | Low | Low |

## 2. Prompt vs. Architecture Corrections

### Prompt-layer corrections (low risk, fast)

| # | Correction | Expected benefit |
|---|------------|------------------|
| P-1 | Add explicit rule: "If the user states an amount covers all labour/transport/materials, treat it as the document total. Do not create separate line items for components already included in the stated total." | Directly addresses Tecco regression. |
| P-2 | Add explicit rule: "When the user corrects an open draft, always return the complete corrected payload. Never treat a correction as a new document." | Reinforces correction handling already partially present (line 81). |
| P-3 | Add explicit rule: "If the user has already supplied a price, do not ask them to confirm it again. Use the supplied value." | Reduces excessive clarification. |

### Architecture corrections (higher effort, structural)

| # | Correction | Expected benefit |
|---|------------|------------------|
| A-1 | Per-turn message persistence to `bolu_messages` (R1). | Conversations survive reloads. |
| A-2 | Price-role classification pre-processing (R2). | Semantic understanding of totals vs. components. |
| A-3 | Key-fact retention beyond 24-message cap (R3). | Early context not forgotten. |
| A-4 | Persistent `hasActiveDraft` flag (R4). | Corrections always merge into open draft. |
| A-5 | Stream buffering + retry (R5). | Mid-stream failures recoverable. |

## 3. Expected Outcomes

| Recommendation | Behavioural change | User impact |
|----------------|-------------------|-------------|
| R1 | Conversation history persists across reloads | No lost context; users can resume |
| R2 | ₦35,000 "covers everything" → single total line | Tecco regression fixed; no double-charging |
| R3 | Client/document/price facts retained past 24 turns | No repeated information requests |
| R4 | Corrections merge into open draft | No accidental duplicate documents |
| R5 | Mid-stream failure → regenerate option | No lost partial generations |
| R6 | Simpler confirmation for simple docs | Faster task completion, less abandonment |

## 4. Risks and Dependencies

| Risk | Dependency | Mitigation |
|------|------------|------------|
| Database write latency on each turn | Supabase client availability | Write asynchronously; don't block response |
| RLS blocks message writes without authenticated user | User must be signed in | Already required for Bolu; no new dependency |
| Price-role classification errors | Accuracy of commercial evidence parser | Keep rule-based fallback; log classification confidence |
| Two-gate simplification may skip validation | `bolu-operations.ts` validation is application-owned | Keep validation; only collapse the user confirmation steps |

## 5. Regression Testing Strategy

### Deterministic tests (Layer 1)

Create tests in `src/tests/bolu-conversation/` covering:

1. **Intent recognition:** "Show me invoice INV-00123" → routes to `search-invoices`; "Create an invoice for Tecno" → routes to write context with client hint.
2. **Clarification discipline:** User says "₦35,000 covers everything" → Bolu does NOT ask "Is this the total?".
3. **Correction handling:** Open draft → 3 non-document turns → correction "actually ₦40,000" → merges into existing draft, not new document.
4. **Context cap:** 30-turn conversation → turn 1 facts (client name) still referenced at turn 30.
5. **Persistence:** Send message → reload page → message and response restored.

### Structured AI evaluation (Layer 2)

Evaluate representative conversations against the 10-dimension rubric (A–J) from `bolu-behavioural-quality-audit.md`. Score each dimension 0–4. Flag any dimension scoring ≤ 1 for remediation.

### Independent validation (Layer 3)

Select a sample covering:
- Document creation (invoice, quotation)
- Document modification (field change, items change, extra charges)
- Read queries (search invoices, receivables)
- Conversations with explicit corrections
- Short (1–3 turn) and long (10+ turn) interactions

Manually adjudicate any disagreements between automated and human evaluation. Measure evaluator agreement.

### Verification method per recommendation

| R# | Verification |
|----|-------------|
| R1 | Send 3 messages, reload, verify all 3 + responses restored |
| R2 | Replay Tecno case: "₦35,000 covers everything" → single ₦35,000 line, no clarification |
| R3 | 30-turn conversation; verify turn-1 client name referenced at turn 30 |
| R4 | Open draft, 3 non-doc turns, correction → merged into existing draft |
| R5 | Simulate mid-stream provider failure; verify regenerate option |

## 6. Reports Created

| Report | Path | Purpose |
|--------|------|---------|
| Historical conversation coverage | `docs/reports/bolu-conversation-quality/historical-conversation-coverage.md` | Database schema, access attempt, missing prerequisites |
| Behavioural quality audit | `docs/reports/bolu-conversation-quality/bolu-behavioural-quality-audit.md` | 10-dimension evaluation framework, hypothesised failures, Tecco regression case |
| Root cause analysis | `docs/reports/bolu-conversation-quality/bolu-root-cause-analysis.md` | Verified findings, behaviour-to-architecture mapping, hypotheses with confidence |
| Remediation roadmap | `docs/reports/bolu-conversation-quality/bolu-remediation-roadmap.md` | Prioritised recommendations, prompt vs. architecture fixes, regression testing |
| Regression cases | `docs/reports/bolu-conversation-quality/bolu-regression-cases.md` | Anonymised representative failures with expected behaviour |

## 7. Verification Performed

- Read all Bolu source files (prompt, context, capabilities, data, operations, proposal engine, runtime, reducer, transport, provider, generation).
- Read all Bolu Supabase migrations (conversation persistence, retention, usage ledger).
- Attempted read-only database query → 401 Unauthorized (RLS requires authenticated user JWT).
- Confirmed no prior `docs/reports/bolu-conversation-quality/` directory existed.

## 8. Missing Capabilities / Access

- **No authenticated Supabase user session** — cannot query `bolu_conversations` or `bolu_messages` (RLS blocks unauthenticated reads).
- **No usage ledger access** — `app_ai_usage_ledger` denies all client access (`USING (false)`).
- **No historical conversation data** — zero conversations or messages available for Layer 2/3 evaluation.
- **No production deployment access** — cannot observe live Bolu behaviour.

All findings above are therefore **architectural hypotheses derived from static code analysis**, not observed behavioural failures in real user conversations.
