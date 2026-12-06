-- WRITTEN ONLY - NOT APPLIED.
--
-- Durable modification idempotency record for Bolu.
-- The application must insert this row in the same transaction as the document
-- update; the unique key makes a second concurrent insert fail.
--
-- This migration only adds the record table and its read policy. Existing
-- objects are not dropped or altered, and no client INSERT policy is granted:
-- writes belong to the tenant persistence RPC.

CREATE TABLE IF NOT EXISTS public.bolu_document_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.entities(id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  operation_id text NOT NULL,
  operation_kind text NOT NULL CHECK (operation_kind IN ('modify')),
  proposal_id text NOT NULL,
  content_hash text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  applying_user_id uuid NOT NULL,
  CONSTRAINT bolu_document_operations_key
    UNIQUE (tenant_id, document_id, operation_id)
);

CREATE INDEX IF NOT EXISTS idx_bolu_document_operations_tenant
  ON public.bolu_document_operations (tenant_id, applied_at DESC);

ALTER TABLE public.bolu_document_operations ENABLE ROW LEVEL SECURITY;

-- Mirrors the existing tenant-member read pattern used by public.bolu_messages.
CREATE POLICY "Tenant members can view their document operations"
  ON public.bolu_document_operations
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.entities e
      WHERE e.id = bolu_document_operations.tenant_id
        AND public.is_workspace_member(e.workspace_id, auth.uid())
    )
  );

REVOKE ALL ON public.bolu_document_operations FROM anon;
GRANT SELECT ON public.bolu_document_operations TO authenticated;
GRANT ALL ON public.bolu_document_operations TO service_role;
