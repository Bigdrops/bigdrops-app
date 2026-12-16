import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const invoicesPagePath = path.resolve('src/pages/Invoices.tsx')
const viewInvoicePagePath = path.resolve('src/pages/ViewInvoice.tsx')
const invoiceActionsPath = path.resolve('src/components/document-view/invoice/useInvoiceActions.ts')
const invoiceOverlaysPath = path.resolve('src/components/document-view/invoice/InvoiceOverlays.tsx')
const revertHandlerPath = path.resolve('backend/BigDrops.Api/Commands/RevertInvoiceToQuotation/RevertInvoiceToQuotationHandler.cs')

test('invoice list quote action routes into the invoice detail revert flow', () => {
  const invoicesSource = fs.readFileSync(invoicesPagePath, 'utf8')
  const viewInvoiceSource = fs.readFileSync(viewInvoicePagePath, 'utf8')
  const invoiceActionsSource = fs.readFileSync(invoiceActionsPath, 'utf8')
  const invoiceOverlaysSource = fs.readFileSync(invoiceOverlaysPath, 'utf8')
  const revertHandlerSource = fs.readFileSync(revertHandlerPath, 'utf8')

  assert.match(invoicesSource, /const handleRevertToQuote = \(\) =>/)
  assert.match(invoicesSource, /openRevertModal:\s*true/)
  assert.match(invoicesSource, /quote:\s*handleRevertToQuote/)
  assert.doesNotMatch(invoicesSource, /Quotations are not available in this version\./)
  assert.match(viewInvoiceSource, /const location = useLocation\(\)/)
  assert.match(viewInvoiceSource, /openRevertModal/)
  assert.match(viewInvoiceSource, /actions\.openRevertFlow\(\)/)
  assert.match(invoiceActionsSource, /const openRevertFlow = useCallback\(\(\) =>/)
  assert.match(invoiceActionsSource, /requestAnimationFrame\(\(\) => ui\.openModal\(MODAL_REVERT\)\)/)
  assert.match(invoiceOverlaysSource, /onRevert=\{openRevertFlow\}/)
  assert.match(invoiceOverlaysSource, /open=\{ui\.isModalOpen\(MODAL_REVERT\)\}/)
  assert.match(revertHandlerSource, /image_url,\s*item_id/)
})
