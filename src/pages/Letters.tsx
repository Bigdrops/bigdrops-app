import { useCallback, useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import { FileText } from "lucide-react"
import Layout from "../components/Layout"
import MobileFab from '@/components/layout/MobileFab'
import ModuleShell from "@/components/layout/ModuleShell"
import ModuleRowCard from "@/components/layout/ModuleRowCard"
import { listLetters } from "@/domain/correspondence/letter/letterRepository"
import type { LetterDocument } from "@/domain/correspondence/letter/types"
import { useEntity } from "@/lib/tenant/contexts"
import { useDocumentPeek } from "@/components/document-peek/use-document-peek"
import { DocumentPeekSheet } from "@/components/document-peek/DocumentPeekSheet"
import type { PeekDocument, PeekLineItem } from "@/components/document-peek/types"
import { getStatusTone } from "@/lib/statusTheme"

export default function Letters() {
  const [search, setSearch] = useState("")
  const [letters, setLetters] = useState<LetterDocument[]>([])
  const navigate = useNavigate()
  const { tenantClient } = useEntity()

  // ─── Hold-to-preview (Design B peek sheet) ────────────────────────────────
  // A letter has a body, not line items, and carries no money.
  const loadLetterPeekItems = useCallback(async (): Promise<PeekLineItem[]> => [], [])
  const documentPeek = useDocumentPeek(loadLetterPeekItems)

  useEffect(() => {
    if (!tenantClient.isReady) return
    listLetters(tenantClient).then(setLetters).catch(() => {})
  }, [tenantClient])

  const filtered = letters.filter(
    (l) =>
      !search ||
      l.subject.toLowerCase().includes(search.toLowerCase()) ||
      l.recipient.companyName.toLowerCase().includes(search.toLowerCase()) ||
      l.identity.documentNumber.toLowerCase().includes(search.toLowerCase()),
  )

  const statusColor = (status: string) => {
    const map: Record<string, string> = {
      draft: "bg-yellow-50 text-yellow-700 dark:bg-yellow-500/10 dark:text-yellow-400",
      approved: "bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-400",
      issued: "bg-green-50 text-green-700 dark:bg-green-500/10 dark:text-green-400",
      archived: "bg-gray-50 text-gray-700 dark:bg-gray-500/10 dark:text-gray-400",
      cancelled: "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-400",
    }
    return map[status] ?? "bg-gray-50 text-gray-700"
  }

  return (
    <Layout title="Official Letters" hidePageHeader>
      <ModuleShell
        eyebrow="Correspondence"
        title="Official Letters"
        summary={`${letters.length} letter${letters.length !== 1 ? "s" : ""}`}
        tone="violet"
        primaryActionLabel="New Letter"
        onPrimaryAction={() => navigate('/letters/new')}
        searchValue={search}
        onSearchChange={(v) => setSearch(v as string)}
        searchPlaceholder="Search by number, recipient or subject..."
        records={filtered}
        renderRow={(letter: LetterDocument) => {
          const id = letter.identity.id
          const peekDocument: PeekDocument = {
            id,
            kind: 'Letter',
            number: letter.identity.documentNumber,
            title: letter.subject,
            client: letter.recipient.companyName,
            status: letter.status.toUpperCase(),
            tone: getStatusTone(letter.status),
            amount: 0,
            showAmounts: false,
            route: `/letters/${id}`,
          }

          return (
            <div
              key={id}
              data-peek-id={id}
              data-document-id={id}
              className="bd-peek-hold"
              {...documentPeek.bind(peekDocument)}
            >
              <ModuleRowCard
                title={letter.subject}
                subtitle={letter.recipient.companyName}
                tertiary={letter.identity.documentNumber}
                statusLabel={letter.status.toUpperCase()}
                statusClassName={statusColor(letter.status)}
                onClick={() => navigate(`/letters/${id}`)}
              />
            </div>
          )
        }}
        emptyState={
          <div className="rounded-[24px] border border-dashed border-bd-border bg-bd-surface/50 py-16 text-center shadow-inner">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-bd-surface-muted text-bd-text-muted">
              <FileText className="h-6 w-6" />
            </div>
            <div className="mt-4 text-sm font-bold text-bd-text">No Letters Found</div>
            <div className="mt-1 text-xs text-bd-text-muted max-w-[280px] mx-auto">
              Create your first official letter to get started.
            </div>
          </div>
        }
      />
      <MobileFab onClick={() => navigate('/letters/new')} ariaLabel="Create letter" />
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
    </Layout>
  )
}
