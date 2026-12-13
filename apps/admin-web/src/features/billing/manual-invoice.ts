import { z } from 'zod';

const addresses = z.array(z.email().max(254)).max(10);

export const manualInvoiceRequest = z.object({
  id: z.guid(),
  studentId: z.guid(),
  collection: z.enum(['send_invoice', 'charge_automatically', 'installments']),
  paymentMethodId: z.string().regex(/^pm_[a-zA-Z0-9]+$/).nullable(),
  terms: z.number().int().min(1).max(365),
  installments: z.object({
    count: z.number().int().min(2).max(12),
    everyDays: z.number().int().min(1).max(30),
  }).nullable(),
  memo: z.string().trim().max(500),
  to: z.array(z.email().max(254)).max(490),
  cc: addresses,
  lines: z.array(z.object({
    sessionStudentId: z.guid().nullable(),
    description: z.string().trim().min(1).max(500),
    amountCents: z.number().int().min(0).max(99_999_999),
  })).min(1).max(100),
}).superRefine((request, ctx) => {
  const sessions = request.lines.flatMap((line) => line.sessionStudentId ?? []);
  if (new Set(sessions).size !== sessions.length)
    ctx.addIssue({ code: 'custom', path: ['lines'], message: 'Each Student Session can appear only once.' });
  const total = request.lines.reduce((sum, line) => sum + line.amountCents, 0);
  if (total > 99_999_999 || request.lines.some((line) => !line.sessionStudentId && line.amountCents === 0))
    ctx.addIssue({ code: 'custom', path: ['lines'], message: 'Enter valid amounts for the invoice items.' });
  if ((request.collection === 'installments') !== Boolean(request.installments) ||
      (request.installments && (total === 0 || request.terms !== request.installments.count * request.installments.everyDays)))
    ctx.addIssue({ code: 'custom', path: ['installments'], message: 'Review the installment schedule before issuing.' });
  if (request.collection === 'charge_automatically' && !request.paymentMethodId)
    ctx.addIssue({ code: 'custom', path: ['paymentMethodId'], message: 'Choose a saved payment method.' });
});

export type ManualInvoiceRequest = z.infer<typeof manualInvoiceRequest>;
