import { useCallback, useState } from "react"
import { useNavigate } from "react-router-dom"
import { Copy, Eye, Receipt } from "lucide-react"
import Layout from "../components/Layout"
import ModuleShell from "@/components/layout/ModuleShell"
import ModuleRowCard from "@/components/layout/ModuleRowCard"
import { DocumentQueryProvider, useDocumentQuery } from "@/context/DocumentQueryContext"
import { formatDisplayDate } from "@/lib/formatters/date"
import { formatNaira } from "@/lib/formatters/money"
import { feedback } from "@/lib/feedback"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import type { ReceiptRow } from "@/domain/receipt/types"
import { useEntity } from "@/lib/tenant/contexts"
import { loadInvoiceItems } from "@/modules/invoices/services/invoiceService"
import { useDocumentPeek } from "@/components/document-peek/use-document-peek"
import { DocumentPeekSheet } from "@/components/document-peek/DocumentPeekSheet"
import { toPeekLineItems, type PeekDocument } from "@/components/document-peek/types"
import { getStatusTone } from "@/lib/statusTheme"

function ReceiptsContent() {
  const { state, patchUpdate, reset, results, loading } = useDocumentQuery("receipts")
  const navigate = useNavigate()
  const [activeReceipt, setActiveReceipt] = useState<ReceiptRow | null>(null)

  const { tenantClient } = useEntity()

  const receipts = results as ReceiptRow[]

  // ─── Hold-to-preview (Design B peek sheet) ────────────────────────────────
  // A receipt has no lines of its own, so the peek shows the paid invoice's.
  const loadReceiptPeekItems = useCallback(
    async (peeked: PeekDocument) => {
      const { data } = await tenantClient
        .from('receipts')
        .select('invoice_id')
        .eq('id', peeked.id)
        .maybeSingle()

      const invoiceId = (data?.invoice_id ?? null) as string | null
      if (!invoiceId) return []

      return toPeekLineItems(await loadInvoiceItems(invoiceId, tenantClient))
    },
    [tenantClient],
  )
  const documentPeek = useDocumentPeek(loadReceiptPeekItems)

  const hasActiveFilters = (
    state.statuses.length > 0 ||
    state.dateRange.from !== null ||
    state.dateRange.to !== null ||
    state.amountRange.min !== null ||
    state.amountRange.max !== null
  )

  const formatDate = (value: string | null | undefined) =>
    formatDisplayDate(value, {
      fallback: "", invalidFallback: "", locale: "en-GB",
      dateOptions: { day: "2-digit", month: "short", year: "numeric" },
    })

  const renderRow = (receipt: ReceiptRow) => {
    const peekDocument: PeekDocument = {
      id: receipt.id,
      kind: 'Receipt',
      number: receipt.receipt_number,
      title: receipt.invoice_number ? `Against invoice ${receipt.invoice_number}` : null,
      client: receipt.client_name || null,
      status: receipt.status === 'voided' ? 'VOIDED' : 'ACTIVE',
      tone: getStatusTone(receipt.status),
      amount: Number(receipt.payment_amount || 0),
      route: `/receipts/${receipt.id}`,
    }

    return (
      <div
        key={receipt.id}
        data-peek-id={receipt.id}
        data-document-id={receipt.id}
        className="bd-peek-hold"
        {...documentPeek.bind(peekDocument)}
      >
        <ModuleRowCard
          title={receipt.client_name || "No client"}
          subtitle={receipt.receipt_number}
          tertiary={formatDate(receipt.payment_date)}
          amount={formatNaira(receipt.payment_amount)}
          statusLabel={receipt.status === "voided" ? "VOIDED" : "ACTIVE"}
          statusClassName={receipt.status === "voided" ? "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-400" : "bg-green-50 text-green-700 dark:bg-green-500/10 dark:text-green-400"}
          onClick={() => navigate(`/receipts/${receipt.id}`)}
          onActionClick={() => setActiveReceipt(receipt)}
        />
      </div>
    )
  }

  return (
    <>
      <ModuleShell
        eyebrow="Financial"
        title="Receipts"
        summary={`${receipts.length} receipts`}
        tone="emerald"
        searchValue={state.search}
        onSearchChange={(value) => patchUpdate({ search: value } as any)}
        searchPlaceholder="Search receipt number, invoice, or client..."
        hasActiveFilters={hasActiveFilters}
        onResetFilters={reset}
        records={receipts}
        renderRow={renderRow}
        emptyState={(
          <div className="rounded-[24px] border border-dashed border-bd-border bg-bd-surface/50 py-16 text-center shadow-inner">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-bd-surface-muted text-bd-text-muted">
              <Receipt className="h-6 w-6" />
            </div>
            <div className="mt-4 text-sm font-bold text-bd-text">No Receipts Found</div>
            <div className="mt-1 text-xs text-bd-text-muted max-w-[280px] mx-auto">
              Receipts are created automatically when payments are recorded on an invoice.
            </div>
          </div>
        )}
      />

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

      <Sheet open={Boolean(activeReceipt)} onOpenChange={(open) => { if (!open) setActiveReceipt(null) }}>
        <SheetContent side="bottom" className="rounded-t-2xl">
          <SheetHeader>
            <SheetTitle>
              {activeReceipt
                ? `${activeReceipt.client_name || "No client"} · ${activeReceipt.receipt_number}`
                : "Receipt"}
            </SheetTitle>
          </SheetHeader>
          <div className="mt-4 space-y-3">
            <button
              className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-bd-text transition-colors hover:bg-bd-surface-muted"
              onClick={() => { if (activeReceipt) { navigate(`/receipts/${activeReceipt.id}`); setActiveReceipt(null) } }}
            >
              <Eye className="h-5 w-5 text-bd-text-muted" /> View Receipt
            </button>
              <button
                className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-bd-text transition-colors hover:bg-bd-surface-muted"
                onClick={async () => {
                  if (activeReceipt) {
                    await navigator.clipboard.writeText(activeReceipt.receipt_number)
                    feedback.success("Receipt number copied")
                    setActiveReceipt(null)
                  }
                }}
              >
              <Copy className="h-5 w-5 text-bd-text-muted" /> Copy Receipt Number
            </button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}

export default function Receipts() {
  return (
    <Layout title="Receipts" hidePageHeader>
      <DocumentQueryProvider module="receipts">
        <ReceiptsContent />
      </DocumentQueryProvider>
    </Layout>
  )
}
