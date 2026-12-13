'use client';
import { EntityActionChip } from '@/shared/components/EntityActionChip';


import { requestOperationalEmail } from '@/features/email/api/operational';

import { useMemo, useState } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Badge,
  DataTableToolbar,
  useToast,
} from '@altitutor/ui';
import { Loader2 } from 'lucide-react';
import {
  useInvoicesList,
  useInvoiceItems,
  formatInvoiceDate,
  formatInvoiceTagText,
  getInvoiceStatusBadge,
  toInvoiceStatusPayload,
  ViewInvoiceModal,
  CreditNoteDialog,
} from '@/features/billing';
import { useCreditNotesByInvoice } from '@/features/billing/hooks/useCreditNotesByInvoice';
import type { DataTableColumnDefinition, DataTableFilterDefinition, DataTableSortOption } from '@altitutor/shared';
import type { InvoiceRow } from '@/features/billing/api/billing';
import { cn, getErrorMessage } from '@/shared/utils';
import { stripeInvoiceDashboardUrl } from '@/shared/utils/stripe-dashboard-urls';
import { ActionsMenu } from '@/shared/components/ActionsMenu';
import { TablePagination } from '@/shared/components/TablePagination';
import { usePaneNavigation } from '@/shared/hooks/usePaneNavigation';
import { useQueryClient } from '@tanstack/react-query';
import { invalidateInvoiceSurfaces } from '@/shared/lib/query-invalidation';
import { useDataTable } from '@/shared/hooks/useDataTable';
import { useQuickFilters } from '@/features/quick-filters/hooks/useQuickFilters';
import { useCurrentStaff } from '@/shared/hooks';
import { useStudentInvoiceOwing } from '@/features/billing/hooks/useInvoicesQuery';
import { CustomerBalanceSummary } from './CustomerBalanceSummary';

interface StudentInvoicesTableProps {
  studentId: string;
}

const INVOICE_STATUSES: InvoiceRow['status'][] = ['draft', 'open', 'paid', 'void', 'uncollectible', 'disputed'];

export function StudentInvoicesTable({ studentId }: StudentInvoicesTableProps) {
  const {router} = usePaneNavigation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: currentStaff } = useCurrentStaff();
  const { data: quickFilters = [] } = useQuickFilters('invoices', undefined, false);
  const owing = useStudentInvoiceOwing(studentId);

  const [activeInvoiceId, setActiveInvoiceId] = useState<string | null>(null);
  const [creditNoteInvoiceId, setCreditNoteInvoiceId] = useState<string | null>(null);
  const [isLoadingAction, setIsLoadingAction] = useState(false);
  const [actionInvoiceId, setActionInvoiceId] = useState<string | null>(null);

  const defaultFilters = useMemo(() => ({}), []);
  const defaultSort = useMemo(() => ({ field: 'invoice_date', direction: 'desc' as const }), []);
  const defaultVisibleColumns = useMemo(
    () => ['invoice_number', 'date', 'items', 'amount', 'status', 'actions'],
    []
  );

  const {
    state,
    setSearch,
    setSort,
    setFilters,
    setPage,
    setPageSize,
    setVisibleColumns,
    applyQuickFilter,
    resetFilters,
  } = useDataTable({
    defaultFilters,
    defaultSort,
    defaultVisibleColumns,
    pageSize: 20,
    skipUrlSync: true,
    filterKeys: ['status', 'from', 'to'],
  });

  const from = (state.filters.from as string[] | undefined)?.[0];
  const to = (state.filters.to as string[] | undefined)?.[0];
  const isCompleteFrom = !!from && /^\d{4}-\d{2}-\d{2}$/.test(from);
  const isCompleteTo = !!to && /^\d{4}-\d{2}-\d{2}$/.test(to);

  const {
    data,
    isLoading,
    isFetching,
    error,
  } = useInvoicesList({
    studentIds: [studentId],
    statuses: (state.filters.status as InvoiceRow['status'][]) || [],
    from: isCompleteFrom ? from : undefined,
    to: isCompleteTo ? to : undefined,
    page: state.page,
    pageSize: state.pageSize,
    orderBy: (state.sortBy as 'invoice_date' | 'created_at' | 'status' | 'amount_due_cents') || 'invoice_date',
    ascending: state.sortDirection === 'asc',
    invoiceNumberSearch: state.search,
  });

  const invoices = useMemo(() => data?.invoices ?? [], [data?.invoices]);

  const total = data?.total || 0;
  const invoiceIds = useMemo(() => invoices.map((inv) => inv.id), [invoices]);
  const { data: invoiceItemsMap = {} } = useInvoiceItems(invoiceIds);
  const { data: creditNotesMap = {} } = useCreditNotesByInvoice(invoiceIds);

  const filterDefinitions: DataTableFilterDefinition[] = useMemo(() => [
    {
      key: 'status',
      label: 'Status',
      options: INVOICE_STATUSES.map((status) => ({
        value: status,
        label: status.charAt(0).toUpperCase() + status.slice(1),
      })),
    },
    {
      key: 'date',
      label: 'Date',
      type: 'date-range',
      fromKey: 'from',
      toKey: 'to',
    },
  ], []);

  const sortOptions: DataTableSortOption[] = [
    { key: 'invoice_date', label: 'Session Date' },
    { key: 'created_at', label: 'Created At' },
    { key: 'status', label: 'Status' },
    { key: 'amount_due_cents', label: 'Amount Due' },
  ];

  const columnDefinitions: DataTableColumnDefinition[] = [
    { key: 'invoice_number', label: 'Invoice #' },
    { key: 'date', label: 'Session Date' },
    { key: 'items', label: 'Invoice Items' },
    { key: 'amount', label: 'Amount Due' },
    { key: 'status', label: 'Status' },
    { key: 'actions', label: 'Actions' },
  ];

  const handleSendInvoiceEmail = async (invoiceId: string) => {
    setActionInvoiceId(invoiceId);
    setIsLoadingAction(true);
    try {
      const response = await requestOperationalEmail(`/api/invoices/${invoiceId}/send-invoice`, {
        method: 'POST',
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to send invoice');
      }

      const result = await response.json();
      const recipients = result.sent || [];
      const recipientText = recipients.length > 0
        ? `Sent to: ${recipients.join(', ')}`
        : 'Invoice email sent successfully';

      toast({
        title: 'Success',
        description: recipientText,
      });

      await invalidateInvoiceSurfaces(queryClient, invoiceId);
    } catch (error: unknown) {
      const errorMessage = getErrorMessage(error);
      toast({
        title: 'Error',
        description: errorMessage || 'Failed to send invoice',
        variant: 'destructive',
      });
    } finally {
      setIsLoadingAction(false);
      setActionInvoiceId(null);
    }
  };

  const handleChargeCard = async (invoiceId: string) => {
    setActionInvoiceId(invoiceId);
    setIsLoadingAction(true);
    try {
      const response = await fetch(`/api/invoices/${invoiceId}/charge-card`, {
        method: 'POST',
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to charge card');
      }

      toast({
        title: 'Success',
        description: 'Payment attempt initiated successfully',
      });

      await invalidateInvoiceSurfaces(queryClient, invoiceId);
    } catch (error: unknown) {
      const errorMessage = getErrorMessage(error);
      toast({
        title: 'Error',
        description: errorMessage || 'Failed to charge card',
        variant: 'destructive',
      });
    } finally {
      setIsLoadingAction(false);
      setActionInvoiceId(null);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">Invoices</h3>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <CustomerBalanceSummary studentId={studentId} />
          <div className="text-sm" aria-live="polite">
            <span className="text-muted-foreground">Total amount owing: </span>
            {owing.isError ? (
              <span role="alert">Unable to load total</span>
            ) : owing.isPending ? (
              <span>Loading…</span>
            ) : owing.data.length === 0 ? (
              <span>No open invoices</span>
            ) : (
              owing.data.map(({ currency, amountCents }) => (
                <span className="ml-2 font-medium" key={currency}>
                  {new Intl.NumberFormat('en-AU', { style: 'currency', currency, currencyDisplay: 'code' }).format(amountCents / 100)}
                </span>
              ))
            )}
          </div>
        </div>
      </div>

      <DataTableToolbar
        state={state}
        onSearchChange={setSearch}
        onFiltersChange={setFilters}
        onSortChange={setSort}
        onGroupByChange={() => {}}
        onVisibleColumnsChange={setVisibleColumns}
        onQuickFilterApply={(qf) => applyQuickFilter(qf, currentStaff?.id)}
        onReset={resetFilters}
        filterDefinitions={filterDefinitions}
        sortOptions={sortOptions}
        columnDefinitions={columnDefinitions}
        quickFilters={quickFilters} viewTarget="invoices" seedScope="student"
        searchPlaceholder="Search invoice numbers..."
        isLoading={isFetching}
      />

      <div className="border rounded-lg">
        <Table>
          <TableHeader>
            <TableRow>
              {state.visibleColumns.includes('invoice_number') && <TableHead>Invoice #</TableHead>}
              {state.visibleColumns.includes('date') && <TableHead>Session Date</TableHead>}
              {state.visibleColumns.includes('items') && <TableHead>Invoice Items</TableHead>}
              {state.visibleColumns.includes('amount') && <TableHead>Amount Due</TableHead>}
              {state.visibleColumns.includes('status') && <TableHead>Status</TableHead>}
              {state.visibleColumns.includes('actions') && <TableHead></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={state.visibleColumns.length} className="text-center h-24">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground mx-auto" />
                </TableCell>
              </TableRow>
            ) : error ? (
              <TableRow>
                <TableCell colSpan={state.visibleColumns.length} className="text-center h-24 text-destructive">
                  Error loading invoices: {error instanceof Error ? error.message : 'Unknown error'}
                </TableCell>
              </TableRow>
            ) : invoices.length === 0 ? (
              <TableRow>
                <TableCell colSpan={state.visibleColumns.length} className="text-center h-24 text-muted-foreground">
                  No invoices found for this student
                </TableCell>
              </TableRow>
            ) : (
              invoices.map((invoice) => {
                const sessionDate = invoice.invoice_date ? new Date(invoice.invoice_date) : null;
                const items = invoiceItemsMap[invoice.id] || [];
                 // Credit notes for this invoice (if any)
                const creditNotes = creditNotesMap[invoice.id] || [];
                const invoiceTagText = formatInvoiceTagText({
          invoiceNumber: invoice.stripe_invoice_number,
                  invoiceDate: invoice.invoice_date,
                  lineItemDescriptions: items.map((item) => item.description || 'Invoice item'),
                  status: invoice.status,
                });
                const canInvoiceAcceptCreditNote =
                  (invoice.status === 'open' || invoice.status === 'paid') &&
                  !!invoice.stripe_invoice_id;
                const totalCreditSettlementCents = creditNotes
                  .filter((note) => note.status !== 'void')
                  .reduce((sum, note) => {
                    type CreditNoteWithSettlement = typeof note & {
                      refund_amount_cents?: number | null;
                      credit_amount_cents?: number | null;
                      out_of_band_amount_cents?: number | null;
                    };

                    const noteWithSettlement = note as CreditNoteWithSettlement;
                    const refund = noteWithSettlement.refund_amount_cents ?? 0;
                    const credit = noteWithSettlement.credit_amount_cents ?? 0;
                    const outOfBand = noteWithSettlement.out_of_band_amount_cents ?? 0;
                    const settlement = refund + credit + outOfBand;
                    return sum + (settlement > 0 ? settlement : note.amount_cents);
                  }, 0);
                const invoiceTotalCents =
                  invoice.total_cents ?? invoice.amount_due_cents ?? 0;
                const isRefunded = invoice.is_refunded;
                const isFullyCredited =
                  totalCreditSettlementCents >= invoiceTotalCents && invoiceTotalCents > 0;

                return (
                  <TableRow
                    key={invoice.id}
                    data-shortcut-record
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => window.dispatchEvent(new CustomEvent('open-invoice-modal', { detail: { id: invoice.id } }))}
                  >
                    {state.visibleColumns.includes('invoice_number') && (
                      <TableCell>
                        <EntityActionChip entityType="invoice" entityId={invoice.id} label={invoice.stripe_invoice_number || 'Invoice'} onClick={() => window.dispatchEvent(new CustomEvent('open-invoice-modal', { detail: { id: invoice.id } }))} />
                      </TableCell>
                    )}
                    {state.visibleColumns.includes('date') && (
                      <TableCell>
                        <span>{sessionDate ? formatInvoiceDate(sessionDate.toISOString()) : '-'}</span>
                      </TableCell>
                    )}
                    {state.visibleColumns.includes('items') && (
                      <TableCell>
                        {items.length > 0 ? (
                          <div className="flex flex-col gap-1">
                            {items.slice(0, 2).map((item) => (
                              <div key={item.id} className="flex items-center justify-between text-xs">
                                <div className="flex items-center gap-1">
                                  <span className={cn(item.is_subsidy && 'text-muted-foreground line-through')}>
                                    {item.description || 'Invoice item'}
                                  </span>
                                  {item.is_subsidy && (
                                    <Badge variant="outline" className="text-xs">Subsidy</Badge>
                                  )}
                                </div>
                                <span className="text-xs font-medium ml-2">
                                  ${((item.amount_cents || 0) / 100).toFixed(2)}
                                </span>
                              </div>
                            ))}
                            {items.length > 2 && (
                              <div className="text-xs text-muted-foreground">
                                +{items.length - 2} more
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground text-sm">-</span>
                        )}
                      </TableCell>
                    )}
                    {state.visibleColumns.includes('amount') && (
                      <TableCell>{`$${((invoice.amount_due_cents || 0) / 100).toFixed(2)}`}</TableCell>
                    )}
                    {state.visibleColumns.includes('status') && (
                      <TableCell>
                        {getInvoiceStatusBadge(toInvoiceStatusPayload(invoice))}
                      </TableCell>
                    )}
                    {state.visibleColumns.includes('actions') && (
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <ActionsMenu
                          type="invoice"
                          entityId={invoice.id}
                          copyTagDisplayText={invoiceTagText}
                          onOpenInPage={() => {
                            router.push(`/invoices/${invoice.id}`);
                          }}
                          onViewPaymentPage={invoice.hosted_invoice_url ? () => {
                            window.open(invoice.hosted_invoice_url!, '_blank', 'noopener,noreferrer');
                          } : undefined}
                          onViewInStripe={invoice.stripe_invoice_id ? () => {
                            window.open(
                              stripeInvoiceDashboardUrl(invoice.stripe_invoice_id!),
                              '_blank',
                              'noopener,noreferrer'
                            );
                          } : undefined}
                          onDownloadPdf={invoice.invoice_pdf ? () => {
                            window.open(invoice.invoice_pdf!, '_blank', 'noopener,noreferrer');
                          } : undefined}
                          onSendInvoice={invoice.status !== 'paid' ? () => handleSendInvoiceEmail(invoice.id) : undefined}
                          onChargeCard={invoice.status !== 'paid' ? () => handleChargeCard(invoice.id) : undefined}
                          onAddCreditNote={
                            canInvoiceAcceptCreditNote
                              ? () => {
                                  if (isRefunded) {
                                    toast({
                                      title: 'Cannot add credit note',
                                      description: 'This invoice has already been refunded.',
                                      variant: 'destructive',
                                    });
                                    return;
                                  }
                                  if (isFullyCredited) {
                                    toast({
                                      title: 'Cannot add credit note',
                                      description: 'This invoice has already been fully credited.',
                                      variant: 'destructive',
                                    });
                                    return;
                                  }
                                  setCreditNoteInvoiceId(invoice.id);
                                }
                              : undefined
                          }
                          isAddCreditNoteDisabled={canInvoiceAcceptCreditNote && (isFullyCredited || isRefunded)}
                          addCreditNoteDisabledReason={
                            isRefunded
                              ? 'This invoice has already been refunded.'
                              : 'This invoice has already been fully credited.'
                          }
                          isLoadingAction={isLoadingAction && actionInvoiceId === invoice.id}
                        />
                      </TableCell>
                    )}
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <TablePagination
        page={state.page}
        pageSize={state.pageSize}
        total={total}
        isFetching={isFetching}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      <ViewInvoiceModal
        isOpen={!!activeInvoiceId}
        invoiceId={activeInvoiceId}
        onClose={() => setActiveInvoiceId(null)}
      />

      {creditNoteInvoiceId && (() => {
        const selectedInvoice = invoices.find((i) => i.id === creditNoteInvoiceId);
        const items = invoiceItemsMap[creditNoteInvoiceId] ?? [];
        if (!selectedInvoice) return null;
        return (
          <CreditNoteDialog
            isOpen={true}
            onClose={() => setCreditNoteInvoiceId(null)}
            invoiceId={creditNoteInvoiceId}
            invoice={{
              stripe_invoice_id: selectedInvoice.stripe_invoice_id,
              stripe_invoice_number: selectedInvoice.stripe_invoice_number,
              amount_due_cents: selectedInvoice.amount_due_cents,
              currency: selectedInvoice.currency,
              status: selectedInvoice.status,
            }}
            invoiceItems={items}
            onSuccess={() => {
              void invalidateInvoiceSurfaces(queryClient, creditNoteInvoiceId);
            }}
          />
        );
      })()}
    </>
  );
}
