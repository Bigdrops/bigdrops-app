import { useCallback, useMemo, useState, useEffect } from "react"
import { useNavigate } from "react-router-dom"
import { Archive, Copy, DollarSign, FileOutput, FolderOpen, FolderPlus, GitBranchPlus, Pencil, Trash2, Truck, Wrench, Workflow } from "lucide-react"
import { useEntity } from "@/lib/tenant/contexts"
import { feedback } from "@/lib/feedback"
import { getUserFacingMutationMessage } from "@/lib/userFacingMutationErrors"
import { invalidateListCache } from '@/lib/cache/listCache'
import Layout from "../components/Layout"
import MobileFab from "../components/layout/MobileFab"
import ModuleShell from "@/components/layout/ModuleShell"
import ModuleRowCard from "@/components/layout/ModuleRowCard"
import { useDocumentPeek } from "@/components/document-peek/use-document-peek"
import { DocumentPeekSheet } from "@/components/document-peek/DocumentPeekSheet"
import { toPeekLineItems, type PeekDocument } from "@/components/document-peek/types"
import { getStatusTone } from "@/lib/statusTheme"
import ConfirmActionDialog from "../components/ConfirmActionDialog"
import LinkedDocumentsSheet from "@/components/document/LinkedDocumentsSheet"
import AttachExistingDocumentSheet from "@/components/document/AttachExistingDocumentSheet"
import ProjectLinkDialog from "@/components/document/ProjectLinkDialog"
import {
  createLinkedDocumentItem,
  createLinkedDocumentsSection,
  createLinkedProjectSection,
} from "@/components/document/linkedDocumentSections"
import { getDocumentActionState, getProjectActionState } from "@/domain/document/documentActionState"
import { getInvoiceListActionDefs, getInvoiceListDeleteActionDef } from "@/domain/invoice/actions"
import { fetchInvoiceChildDocuments, fetchProjectSummary, getInvoiceSourceDocument } from "@/domain/documentRelationships"
import { loadInvoiceById, loadInvoiceItems, loadInvoiceCustomFields } from "@/modules/invoices/services/invoiceService"
import { formatDisplayDate } from "@/lib/formatters/date"
import { formatNaira } from "@/lib/formatters/money"
import InvoiceListActionSheet from "@/components/invoice/InvoiceListActionSheet"
import { Receipt } from "lucide-react"
import { INVOICE_CACHE_KEY, type InvoiceRow } from "@/hooks/useInvoiceList"
import { getNextInvoiceNumber } from "@/domain/documentConversion"
import { useSettings } from '@/hooks/useSettings'
import { resolvePrefix } from '@/domain/prefixConstants'
import { calculateInvoiceFinancialState } from "@/domain/invoice/financialState"
import { resolveInvoiceStatus } from "@/domain/invoice/resolveInvoiceStatus"
import { DocumentQueryProvider, useDocumentQuery } from "@/context/DocumentQueryContext"
import QueryFilterOverlay from "@/components/query/QueryFilterOverlay"
import { useMultiSelect } from "@/hooks/useMultiSelect"
import SelectableRowCard from "@/components/batch/SelectableRowCard"
import BatchActionFooter, { createInvoiceBatchActions } from "@/components/batch/BatchActionFooter"
import { ContextualExportDropdown } from "@/components/export/ContextualExportDropdown"
import { useDocumentSearch } from "@/hooks/useDocumentSearch"
import { DocumentSearchResults } from "@/components/search/DocumentSearchResults"
import { searchResultSummary } from "@/domain/search/summary"

function InvoicesContent() {
  // ─── QUERY PLATFORM BINDING (single source of truth) ───
  const { tenantClient, entity } = useEntity()
  const entityId = entity?.id ?? null
  const { state, patchUpdate, reset, results, loading } = useDocumentQuery("invoices")
  const { settings } = useSettings()

  // ─── Document search platform ────────────────────────────────────────────
  const documentSearch = useDocumentSearch({ document_types: ['invoice'] })
  const isSearchActive = state.search.trim().length >= 2

  // Keep document search hook in sync with the shared search term
  useEffect(() => {
    documentSearch.setSearch(state.search)
  }, [state.search])

  // ─── NON-FILTER STATE (page-specific, not query-related) ───
  const [activeInvoice, setActiveInvoice] = useState<InvoiceRow | null>(null)
  const [showArchiveWarn, setShowArchiveWarn] = useState(false)
  const [showDeleteWarn,  setShowDeleteWarn]  = useState(false)
  const [isArchiving, setIsArchiving] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [attachKind, setAttachKind]       = useState<"csr" | "waybill" | null>(null)
  const [showAttachSheet, setShowAttachSheet] = useState(false)
  const [activeInvoiceRelatedDocs, setActiveInvoiceRelatedDocs] = useState<{ csrs: any[], waybills: any[] }>({ csrs: [], waybills: [] })
  const [activeInvoiceProject, setActiveInvoiceProject] = useState<any>(null)
  const [activeInvoiceCustomFields, setActiveInvoiceCustomFields] = useState<any>(null)
  const [showProjectLinkDialog, setShowProjectLinkDialog] = useState(false)
  const [showLinkedDocuments, setShowLinkedDocuments] = useState(false)
  const [showFilterOverlay, setShowFilterOverlay] = useState(false)
  const navigate = useNavigate()

  // ─── Hold-to-preview (Design B peek sheet) ────────────────────────────────
  const loadInvoicePeekItems = useCallback(
    async (peeked: PeekDocument) => toPeekLineItems(await loadInvoiceItems(peeked.id, tenantClient)),
    [tenantClient],
  )
  const documentPeek = useDocumentPeek(loadInvoicePeekItems)

  // ─── Typed results ───
  const invoices = results as InvoiceRow[]

  // ─── MULTI-SELECT BATCH STATE ───
  const multiSelect = useMultiSelect()

  // ─── Batch actions for invoices ───
  const batchActions = useMemo(() => createInvoiceBatchActions(tenantClient, () => {
    patchUpdate({ search: state.search } as any)
  }), [tenantClient, patchUpdate, state.search])

  const closeSheet = () => {
    setActiveInvoice(null)
    setShowArchiveWarn(false)
    setShowDeleteWarn(false)
    setActiveInvoiceCustomFields(null)
  }

  const handleEdit  = () => { if (activeInvoice?.id) { closeSheet(); navigate(`/invoices/edit/${activeInvoice.id}`) } }
  const handleAdvance = () => {
    const invoiceId = activeInvoice?.id
    closeSheet()
    if (!invoiceId) return
    navigate(`/invoices/${invoiceId}`, { state: { openAdvanceSheet: true } })
  }

  const handleRevertToQuote = () => {
    const invoiceId = activeInvoice?.id
    closeSheet()
    if (!invoiceId) return
    navigate(`/invoices/${invoiceId}`, { state: { openRevertModal: true } })
  }

  const handleClone = async () => {
    const inv = activeInvoice
    closeSheet()
    if (!inv) return;
    try {
      const invoiceDetail = await loadInvoiceById(inv.id, tenantClient)
      if (!invoiceDetail) throw new Error("Invoice not found")
      const srcItems = await loadInvoiceItems(inv.id, tenantClient)
      invalidateListCache(INVOICE_CACHE_KEY)
      navigate("/invoices/new", {
        state: {
          prefill: {
            ...invoiceDetail,
            invoice_number: '',
            client_id: null,
            client_name: "",
            project_id: null,
            status: "unpaid",
            issue_date: new Date().toISOString().split("T")[0],
            due_date: null,
            custom_fields: {},
          },
          prefillItems: (srcItems || []).map(it => ({ ...it, id: null })),
        }
      })
    } catch (err: any) {
      feedback.error(getUserFacingMutationMessage(err, { action: 'create' }))
    }
  }

  const handleArchive = async () => {
    const inv = activeInvoice
    if (!inv) return;
    try {
      setIsArchiving(true)
      const { error } = await tenantClient.from("invoices").update({ archived_at: new Date().toISOString() }).eq("id", inv.id)
      if (error) throw error
      invalidateListCache(INVOICE_CACHE_KEY)
      feedback.success('Invoice archived')
      closeSheet()
      // Trigger re-fetch by resetting search (forces adapter re-run)
      patchUpdate({ search: state.search })
    } catch (err: any) {
      feedback.error(getUserFacingMutationMessage(err, { action: 'save' }))
    } finally {
      setIsArchiving(false)
      setShowArchiveWarn(false)
    }
  }

  const handleDelete = async () => {
    const inv = activeInvoice
    if (!inv) return;
    try {
      setIsDeleting(true)
      // Phase 3: composite delete (invoice + items) is atomic via the tenant RPC.
      if (entityId) {
        const { error } = await tenantClient.rpc("delete_invoice_with_items_transaction", {
          p_entity_id: entityId,
          p_invoice_id: inv.id,
        })
        if (error) throw error
      } else {
        await tenantClient.from("invoice_items").delete().eq("invoice_id", inv.id)
        const { error } = await tenantClient.from("invoices").delete().eq("id", inv.id)
        if (error) throw error
      }
      invalidateListCache(INVOICE_CACHE_KEY)
      feedback.success('Invoice deleted permanentely')
      closeSheet()
      patchUpdate({ search: state.search })
    } catch (err: any) {
      feedback.error(getUserFacingMutationMessage(err, { action: 'save' }))
    } finally {
      setIsDeleting(false)
      setShowDeleteWarn(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    const loadActiveInvoiceRelationships = async () => {
      if (!activeInvoice?.id) {
        setActiveInvoiceRelatedDocs({ csrs: [], waybills: [] })
        setActiveInvoiceProject(null)
        setActiveInvoiceCustomFields(null)
        return
      }
      const [relatedDocs, project, customFields] = await Promise.all([
        fetchInvoiceChildDocuments(activeInvoice.id, tenantClient),
        activeInvoice.project_id ? fetchProjectSummary(activeInvoice.project_id, tenantClient) : Promise.resolve(null),
        loadInvoiceCustomFields(activeInvoice.id, tenantClient),
      ])
      if (cancelled) return
      setActiveInvoiceRelatedDocs(relatedDocs)
      setActiveInvoiceProject(project)
      setActiveInvoiceCustomFields(customFields)
    }
    void loadActiveInvoiceRelationships()
    return () => { cancelled = true }
  }, [activeInvoice?.id, activeInvoice?.project_id, tenantClient])

  const activeInvoiceSource = activeInvoice ? getInvoiceSourceDocument({ custom_fields: activeInvoiceCustomFields }) : null
  const isStandalone = Boolean(activeInvoice) && !activeInvoiceSource
  const invoiceProjectState = getProjectActionState({ projectId: activeInvoice?.project_id, project: activeInvoiceProject })
  const invoiceDocumentState = getDocumentActionState({
    sourceDocument: activeInvoiceSource,
    relatedDocuments: [...(activeInvoiceRelatedDocs.csrs || []), ...(activeInvoiceRelatedDocs.waybills || [])],
  })

  const activeInvoiceLinkedSections = activeInvoice ? [
    createLinkedDocumentsSection({
      key: "source", title: "Source", description: "Documents this invoice came from.",
      items: activeInvoiceSource ? [
        createLinkedDocumentItem({
          key: `source-${activeInvoiceSource.id || activeInvoiceSource.number || "invoice-source"}`,
          label: `${activeInvoiceSource.type === "quotation" ? "Quotation" : "Document"} ${activeInvoiceSource.number || activeInvoiceSource.id || "Linked source"}`,
          subtitle: activeInvoiceSource.po_number ? `PO ${activeInvoiceSource.po_number}` : "Open the source document",
          onClick: () => {
            if (activeInvoiceSource.id) navigate(`/${activeInvoiceSource.type === "quotation" ? "quotations" : "invoices"}/${activeInvoiceSource.id}`)
          },
          disabled: !activeInvoiceSource.id,
        }),
      ].filter(Boolean) : [],
    }),
    createLinkedDocumentsSection({
      key: "generated", title: "Generated / Child Documents", description: "Documents created from this invoice.",
      items: [
        createLinkedDocumentItem({ key: "attach-csr", label: "Attach Existing CSR", subtitle: "Search and link a CSR to this invoice", onClick: () => { setShowLinkedDocuments(false); setAttachKind("csr"); setShowAttachSheet(true) } }),
        createLinkedDocumentItem({ key: "attach-waybill", label: "Attach Existing Waybill", subtitle: "Search and link a waybill to this invoice", onClick: () => { setShowLinkedDocuments(false); setAttachKind("waybill"); setShowAttachSheet(true) } }),
        ...(activeInvoiceRelatedDocs.csrs || []).map((csr: any) => createLinkedDocumentItem({ key: `csr-${csr.id}`, label: `CSR ${csr.csr_number || csr.id}`, subtitle: "Open linked CSR", onClick: () => navigate(`/csr/${csr.id}`) })),
        ...(activeInvoiceRelatedDocs.waybills || []).map((waybill: any) => createLinkedDocumentItem({ key: `waybill-${waybill.id}`, label: `Waybill ${waybill.waybill_number || waybill.id}`, subtitle: "Open linked waybill", onClick: () => navigate(`/waybills/${waybill.id}`) })),
      ].filter(Boolean),
    }),
    createLinkedProjectSection({ project: activeInvoiceProject, description: "Project connected to this invoice.", onOpenProject: () => navigate(`/projects/${activeInvoiceProject.id}`) }),
  ] : []

  const handleAttachExisting = async (item: any) => {
    if (!item?.id || !activeInvoice || !attachKind) return
    if (attachKind === "csr") {
      await tenantClient.from("csrs").update({ linked_invoice_id: activeInvoice.id }).eq("id", item.id)
    }
    if (attachKind === "waybill") {
      await tenantClient.from("waybills").update({ invoice_id: activeInvoice.id }).eq("id", item.id)
    }
    const relatedDocs = await fetchInvoiceChildDocuments(activeInvoice.id, tenantClient)
    setActiveInvoiceRelatedDocs(relatedDocs)
    setShowAttachSheet(false)
    setAttachKind(null)
  }

  const formatInvoiceDate = (value: string | null | undefined) => formatDisplayDate(value, {
    fallback: "", invalidFallback: "", locale: "en-GB",
    dateOptions: { day: "2-digit", month: "short", year: "numeric" },
  })

  const renderInvoiceRow = (invoice: InvoiceRow) => {
    const resolved = resolveInvoiceStatus(invoice as any)
    const peekDocument: PeekDocument = {
      id: invoice.id,
      kind: 'Invoice',
      number: invoice.invoice_number || 'Invoice',
      title: (invoice as { invoice_title?: string | null }).invoice_title || null,
      client: invoice.client_name || null,
      status: resolved.display_labels.join(' · '),
      tone: getStatusTone(resolved.primary),
      amount: Number(invoice.total || 0),
      route: `/invoices/${invoice.id}`,
    }

    return (
      <div
        key={invoice.id}
        data-peek-id={invoice.id}
        data-document-id={invoice.id}
        className="bd-peek-hold"
        {...documentPeek.bind(peekDocument)}
      >
        <ModuleRowCard
          title={invoice.client_name || "No client"}
          subtitle={invoice.invoice_number || "Invoice"}
          tertiary={formatInvoiceDate(invoice.issue_date) || "No date"}
          amount={formatNaira(invoice.total)}
          statusLabel={resolved.display_labels}
          statusClassName={resolved.display_classes}
          onClick={() => navigate(`/invoices/${invoice.id}`)}
          onActionClick={() => setActiveInvoice(invoice)}
        />
      </div>
    )
  }

  // ─── PLATFORM-BOUND FILTER OPTIONS (derived from state) ───
  const hasActiveFilters = (
    state.statuses.length > 0 ||
    state.dateRange.from !== null ||
    state.dateRange.to !== null ||
    state.amountRange.min !== null ||
    state.amountRange.max !== null
  )

  return (
    <>
      <ModuleShell
        eyebrow="Sales" title="Invoices"
        summary={
          isSearchActive
            ? searchResultSummary(documentSearch.results.length, documentSearch.has_more, documentSearch.loading)
            : `${invoices.length} invoices`
        }
        tone="blue"
        searchValue={state.search}
        onSearchChange={(value) => patchUpdate({ search: value } as any)}
        searchPlaceholder="Search by invoice number or client..."
        hasActiveFilters={hasActiveFilters}
        onResetFilters={reset}
        onFilterClick={() => setShowFilterOverlay(prev => !prev)}
        headerActions={
          <ContextualExportDropdown
            domain="INVOICES"
            data={invoices as unknown as Record<string, unknown>[]}
            supportedFormats={['CSV_SUMMARY', 'CSV_FLATTENED_LINE_ITEMS', 'JSON_RAW']}
            recordCount={invoices.length}
          />
        }
        records={isSearchActive ? [] : invoices} renderRow={renderInvoiceRow} loadMoreLabel="Load more invoices"
        filterOverlay={
          <QueryFilterOverlay open={showFilterOverlay} onClose={() => setShowFilterOverlay(false)} module="invoices" />
        }
        beforeListContent={isSearchActive ? (
          <DocumentSearchResults
            results={documentSearch.results}
            loading={documentSearch.loading}
            error={documentSearch.error}
            hasMore={documentSearch.has_more}
            onNavigate={(r) => navigate(r.route)}
          />
        ) : undefined}
        emptyState={isSearchActive ? null : (
          <div className="rounded-[24px] border border-dashed border-bd-border bg-bd-surface/50 py-16 text-center shadow-inner">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-bd-surface-muted text-bd-text-muted"><Receipt className="h-6 w-6" /></div>
            <div className="mt-4 text-sm font-bold text-bd-text">No Invoices Found</div>
            <div className="mt-1 text-xs text-bd-text-muted max-w-[280px] mx-auto">Create your first invoice to start tracking sales, or adjust your filters to find existing records.</div>
          </div>
        )}
        onPrimaryAction={() => navigate("/invoices/new")} primaryActionLabel="New Invoice"
      />

      <MobileFab onClick={() => navigate("/invoices/new")} ariaLabel="Create invoice" />
      <DocumentPeekSheet
        document={documentPeek.document}
        items={documentPeek.items}
        itemsState={documentPeek.itemsState}
        onOpen={() => {
          const route = documentPeek.document?.route
          if (!route) return
          documentPeek.dismiss()
          navigate(route)
        }}
        onDismiss={documentPeek.dismiss}
      />

      <InvoiceListActionSheet
        open={Boolean(activeInvoice) && !showArchiveWarn && !showDeleteWarn}
        onOpenChange={(open) => { if (!open) setActiveInvoice(null) }}
        eyebrow="Invoice"
        title={activeInvoice ? `${activeInvoice.client_name || "No client"} · ${activeInvoice.invoice_number || "Invoice"}` : "Invoice"}
        subtitle={activeInvoice ? (() => {
          const { displayStatus } = calculateInvoiceFinancialState({ invoiceTotal: Number(activeInvoice.total || 0), status: activeInvoice.status, payments: activeInvoice.payments })
          return `${formatNaira(activeInvoice.total)} · ${displayStatus} · Fast access actions from list context`
        })() : undefined}
        actions={activeInvoice ? (() => {
          const { paymentState } = calculateInvoiceFinancialState({ invoiceTotal: Number(activeInvoice.total || 0), status: activeInvoice.status, payments: activeInvoice.payments })
          const actionDefs = getInvoiceListActionDefs({
            projectActionLabel: invoiceProjectState.label, hasProject: invoiceProjectState.hasProject,
            documentActionLabel: invoiceDocumentState.label, hasLinkedDocuments: invoiceDocumentState.hasLinkedDocuments,
            isPaid: paymentState === "paid", isStandalone,
          })
          const iconMap: Record<string, React.ReactNode> = {
            pencil: <Pencil className="h-6 w-6" />, folderOpen: <FolderOpen className="h-6 w-6" />,
            folderPlus: <FolderPlus className="h-6 w-6" />, workflow: <Workflow className="h-6 w-6" />, gitBranchPlus: <GitBranchPlus className="h-6 w-6" />,
            dollarSign: <DollarSign className="h-6 w-6" />, copy: <Copy className="h-6 w-6" />, fileOutput: <FileOutput className="h-6 w-6" />,
            wrench: <Wrench className="h-6 w-6" />, truck: <Truck className="h-6 w-6" />, archive: <Archive className="h-6 w-6" />, trash: <Trash2 className="h-6 w-6" />,
          }
          const handlers: Record<string, () => void> = {
            edit: handleEdit,
            project: () => { activeInvoice.project_id ? navigate(`/projects/${activeInvoice.project_id}`) : setShowProjectLinkDialog(true) },
            documents: () => setShowLinkedDocuments(true),
            payment: () => { closeSheet(); navigate(`/invoices/${activeInvoice.id}`) },
            clone: handleClone, advance: handleAdvance, quote: handleRevertToQuote,
            csr: () => { closeSheet(); feedback.info("Service reports are not available in this version.") },
            waybill: () => { closeSheet(); feedback.info("Waybills are not available in this version.") },
            archive: () => setShowArchiveWarn(true),
          }
          return actionDefs.map((action) => ({ key: action.key, label: action.label, icon: iconMap[action.iconKey], onClick: handlers[action.key], closeOnClick: action.closeOnClick }))
        })() : []}
        deleteAction={activeInvoice ? (() => {
          const deleteDef = getInvoiceListDeleteActionDef()
          return { key: deleteDef.key, label: deleteDef.label, icon: <Trash2 className="h-6 w-6" />, onClick: () => setShowDeleteWarn(true), closeOnClick: deleteDef.closeOnClick }
        })() : undefined}
      />
      <ConfirmActionDialog open={showArchiveWarn} onOpenChange={setShowArchiveWarn} title="Archive invoice?" description="This invoice will be hidden from the active list until it is restored from archives." confirmLabel="Archive" onConfirm={() => { void handleArchive() }} loading={isArchiving} />
      <ConfirmActionDialog open={showDeleteWarn} onOpenChange={setShowDeleteWarn} title="Delete invoice?" description="Deleting is permanent and cannot be undone." confirmLabel="Delete Forever" onConfirm={() => { void handleDelete() }} loading={isDeleting} />
      <LinkedDocumentsSheet open={showLinkedDocuments} onOpenChange={setShowLinkedDocuments} title="Linked Documents" subtitle={activeInvoice?.invoice_number || "Invoice"} sections={activeInvoiceLinkedSections} />
      <AttachExistingDocumentSheet open={showAttachSheet} onOpenChange={setShowAttachSheet} title={attachKind === "csr" ? "Attach Existing CSR" : "Attach Existing Waybill"} description={activeInvoice?.invoice_number || "Invoice"} table={attachKind === "csr" ? "csrs" : "waybills"} numberField={attachKind === "csr" ? "csr_number" : "waybill_number"} clientField="client_name" poField="po_number" linkedInvoiceField={attachKind === "csr" ? "linked_invoice_id" : "invoice_id"} currentInvoiceId={activeInvoice?.id} currentClientName={activeInvoice?.client_name || undefined} searchPlaceholder={attachKind === "csr" ? "Search CSR number, client, or PO" : "Search waybill number, client, or PO"} onAttach={handleAttachExisting} />
      <ProjectLinkDialog open={showProjectLinkDialog} onOpenChange={setShowProjectLinkDialog} tableName="invoices" recordId={activeInvoice?.id || null} documentLabel="Invoice" onLinked={async () => { patchUpdate({ search: state.search } as any); setActiveInvoice(null) }} />
    </>
  )
}

// ─── EXPORTED PAGE (wrapped with DocumentQueryProvider) ───
export default function Invoices() {
  return (
    <Layout title="Invoices" hidePageHeader>
      <DocumentQueryProvider module="invoices">
        <InvoicesContent />
      </DocumentQueryProvider>
    </Layout>
  )
}
