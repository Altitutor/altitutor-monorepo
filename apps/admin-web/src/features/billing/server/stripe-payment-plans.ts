import 'server-only';
import Stripe from 'stripe';

export const stripePaymentPlansVersion = '2026-08-26.preview';

export async function supportsStripePaymentPlans(stripe: Stripe): Promise<boolean> {
  try {
    await stripe.rawRequest('GET', '/v1/payment_plans?limit=1', undefined, { apiVersion: stripePaymentPlansVersion });
    return true;
  } catch (error) {
    if (error instanceof Stripe.errors.StripeError &&
      [400, 403, 404].includes(error.statusCode ?? 0)) return false;
    throw error;
  }
}

export async function createStripePaymentPlan(
  stripe: Stripe,
  invoiceId: string,
  plan: { count: number; everyDays: number },
  idempotencyKey: string,
) {
  const share = Math.floor(100 / plan.count);
  const remainder = 100 % plan.count;
  await stripe.rawRequest('POST', '/v1/payment_plans', {
    collects_on: [{ type: 'invoice_details', invoice_details: { invoice: invoiceId } }],
    schedule: {
      type: 'amounts_due',
      amounts_due: {
        amounts: Array.from({ length: plan.count }, (_, index) => ({
          type: 'percentage',
          percentage: share + (index < remainder ? 1 : 0),
          description: `Payment ${index + 1}`,
          due_date: { type: 'relative', relative: { interval: 'day', count: (index + 1) * plan.everyDays } },
        })),
      },
    },
  }, { apiVersion: stripePaymentPlansVersion, idempotencyKey });
}
