import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { serveWithSentry } from '../_shared/sentry.ts';
import {
  buildStudentPaymentMethodInsert,
  decidePersistFromSetupIntent,
  isPaymentMethodUniqueViolation,
  stripeId,
} from '../_shared/student-payment-method.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import Stripe from 'npm:stripe@16.6.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(resp: unknown, status = 200) {
  return new Response(JSON.stringify(resp), {
    status,
    headers: { 
      'Content-Type': 'application/json',
      ...corsHeaders 
    },
  });
}

// Stripe retains API v1 idempotency keys for at least 24 hours. Leave a
// margin so a request started near the cutoff cannot outlast that window.
const CUSTOMER_CREATE_RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;

async function createReservedStripeCustomer(
  stripe: Stripe,
  params: Stripe.CustomerCreateParams,
  reservationId: string,
): Promise<Stripe.Customer | null> {
  const idempotencyKey = `student-payment-customer:${reservationId}`;
  for (const delayMs of [0, 100, 250, 500]) {
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    try {
      return await stripe.customers.create(params, { idempotencyKey, maxNetworkRetries: 2 });
    } catch (error) {
      if (!(error instanceof Stripe.errors.StripeError) || error.code !== 'idempotency_key_in_use') {
        throw error;
      }
    }
  }
  return null;
}

type PersistSetupIntentOutcome =
  | { verified: true }
  | { verified: false; retryable: boolean; code: string };

type PersistDb = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        maybeSingle: () => Promise<{
          data: { stripe_customer_id?: string } | null;
          error: { code?: string } | null;
        }>;
      } & Promise<{
        data: { stripe_payment_method_id?: string }[] | null;
        error: { code?: string } | null;
      }>;
    };
    insert: (row: ReturnType<typeof buildStudentPaymentMethodInsert>) => Promise<{
      error: { code?: string } | null;
    }>;
  };
};

async function persistSucceededSetupIntent(input: {
  stripe: Stripe;
  supabaseService: PersistDb;
  studentId: string;
  setupIntentId: string;
}): Promise<PersistSetupIntentOutcome> {
  const { stripe, supabaseService, studentId, setupIntentId } = input;

  const { data: billing, error: billingError } = await supabaseService
    .from('students_billing')
    .select('stripe_customer_id')
    .eq('student_id', studentId)
    .maybeSingle();

  if (billingError || !billing?.stripe_customer_id) {
    return { verified: false, retryable: true, code: 'billing_not_initialized' };
  }

  let setupIntent: Stripe.SetupIntent;
  try {
    setupIntent = await stripe.setupIntents.retrieve(setupIntentId);
  } catch {
    return { verified: false, retryable: true, code: 'setup_intent_not_found' };
  }

  const decision = decidePersistFromSetupIntent({
    studentId,
    stripeCustomerId: billing.stripe_customer_id,
    setupIntent: {
      id: setupIntent.id,
      status: setupIntent.status,
      customer: stripeId(setupIntent.customer),
      payment_method: stripeId(setupIntent.payment_method),
      metadata: setupIntent.metadata ?? {},
    },
  });

  if (decision.action === 'reject') {
    return {
      verified: false,
      retryable: decision.retryable,
      code: decision.code,
    };
  }

  const { data: existingMethods, error: existingError } = await supabaseService
    .from('student_payment_methods')
    .select('id, stripe_payment_method_id')
    .eq('student_id', studentId);

  if (existingError) {
    return { verified: false, retryable: true, code: 'payment_query_failed' };
  }

  if (
    existingMethods?.some(
      (method) => method.stripe_payment_method_id === decision.paymentMethodId,
    )
  ) {
    return { verified: true };
  }

  const paymentMethod = await stripe.paymentMethods.retrieve(
    decision.paymentMethodId,
  );
  const card =
    paymentMethod && typeof paymentMethod === 'object' && 'card' in paymentMethod
      ? (paymentMethod.card ?? null)
      : null;

  const { error: insertError } = await supabaseService
    .from('student_payment_methods')
    .insert(
      buildStudentPaymentMethodInsert({
        studentId,
        paymentMethodId: decision.paymentMethodId,
        isDefault: !existingMethods || existingMethods.length === 0,
        card,
      }),
    );

  if (insertError && !isPaymentMethodUniqueViolation(insertError)) {
    console.error('[payment-methods] Failed to save payment method:', insertError);
    return { verified: false, retryable: true, code: 'payment_persist_failed' };
  }

  return { verified: true };
}

serveWithSentry('payment-methods', async (req: Request, sentry) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY')?.trim();
  if (!STRIPE_SECRET_KEY) return json({ error: 'Stripe key not configured' }, 500);
  const stripe = new Stripe(STRIPE_SECRET_KEY, { apiVersion: '2024-06-20' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  
  // Create service role client for database operations (bypasses RLS)
  const supabaseService = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false }
  });

  // Parse body first to check if this is a registration flow
  const body = await req.json();
  const { action, studentId, paymentMethodId, email, name, registrationToken, setupIntentId } = body;

  // Check if this is a registration flow (no auth required)
  const isRegistrationFlow = !!registrationToken;

  let authenticatedStudentId: string | null = null;
  let isAdminStaff = false;

  if (!isRegistrationFlow) {
    // Normal flow: require authentication
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Missing authorization header' }, 401);
    
    const supabaseAuth = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false }
    });

    // Verify user is authenticated
    const { data: { user }, error: authError } = await supabaseAuth.auth.getUser();
    if (authError || !user) {
      return json({ error: 'Unauthorized' }, 401);
    }

    // Check if user is admin staff
    const { data: staff } = await supabaseService
      .from('staff')
      .select('role, status')
      .eq('user_id', user.id)
      .maybeSingle();
    
    isAdminStaff = staff?.role === 'ADMINSTAFF' && staff.status === 'ACTIVE';

    // Get student record for non-admin users
    if (!isAdminStaff) {
      const { data: student, error: studentError } = await supabaseService
        .from('students')
        .select('id')
        .eq('user_id', user.id)
        .maybeSingle();

      if (studentError || !student) {
        return json({ error: 'Student not found' }, 404);
      }
      authenticatedStudentId = student.id;
    }
  } else {
    // Registration flow: validate token instead of auth
    if (!registrationToken) {
      return json({ error: 'Registration token required' }, 400);
    }

    const { data: isRevoked, error: revocationError } = await supabaseService
      .rpc('service_is_public_link_revoked', {
        p_purpose: 'REGISTRATION',
        p_token: registrationToken,
      });

    if (revocationError) {
      sentry.captureException(revocationError);
      return json({ error: 'Registration link validation unavailable' }, 503);
    }

    if (isRevoked === true) {
      return json({ error: 'Registration link was revoked' }, 404);
    }

    const studentQuery = supabaseService
      .from('students')
      .select('id, status, user_id');
    const isLegacyUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      .test(registrationToken);
    const { data: student, error: studentError } = isLegacyUuid
      ? await studentQuery.or(
          `registration_public_token.eq.${registrationToken},legacy_registration_token.eq.${registrationToken}`
        ).maybeSingle()
      : await studentQuery.eq('registration_public_token', registrationToken).maybeSingle();

    if (studentError || !student) {
      return json({ error: 'Invalid registration link' }, 404);
    }

    if (student.status === 'ACTIVE') {
      return json({ error: 'Student already registered' }, 400);
    }

    if (student.status !== 'TRIAL') {
      return json({ error: 'Registration is unavailable for this student' }, 409);
    }

    authenticatedStudentId = student.id;
    
    // Security: Only allow specific actions for registration flow
    if (action !== 'create_setup_intent' && action !== 'verify_payment_method') {
      return json({ error: 'Action not allowed for registration flow' }, 403);
    }
  }

  try {

    if (!action) {
      return json({ error: 'Missing action parameter' }, 400);
    }

    // Determine target student ID
    // Admin staff can specify studentId, students can only use their own
    const targetStudentId = isAdminStaff 
      ? (studentId || authenticatedStudentId)
      : authenticatedStudentId;

    if (!targetStudentId) {
      return json({ error: 'Student ID required' }, 400);
    }

    // Verify student exists
    const { data: targetStudent, error: targetStudentError } = await supabaseService
      .from('students')
      .select('id, first_name, last_name, email')
      .eq('id', targetStudentId)
      .maybeSingle();

    if (targetStudentError || !targetStudent) {
      return json({ error: 'Student not found' }, 404);
    }

    // Handle different actions
    if (action === 'create_setup_intent') {
      const { data: reservation, error: prepareError } = await supabaseService
        .rpc('service_prepare_student_payment_customer', {
          p_student_id: targetStudentId,
          p_email: email || targetStudent.email,
          p_name: name || `${targetStudent.first_name} ${targetStudent.last_name}`,
        })
        .single<{
          stripe_customer_id: string | null;
          reservation_id: string | null;
          customer_email: string | null;
          customer_name: string | null;
          reserved_at: string | null;
        }>();

      if (prepareError || !reservation) {
        console.error('[payment-methods] Failed to prepare billing record', prepareError);
        return json({ error: 'Failed to create billing record' }, 500);
      }

      let customerId = reservation.stripe_customer_id;
      if (!customerId) {
        const { reservation_id, customer_email, customer_name, reserved_at } = reservation;
        if (!reservation_id || customer_name === null || !reserved_at) {
          return json({ error: 'Failed to create billing record' }, 500);
        }
        if (Date.now() >= Date.parse(reserved_at) + CUSTOMER_CREATE_RETRY_WINDOW_MS) {
          console.error('[payment-methods] Stripe Customer setup needs reconciliation', reservation_id);
          return json({ error: 'Payment setup needs support' }, 503);
        }

        let customer: Stripe.Customer | null;
        try {
          customer = await createReservedStripeCustomer(stripe, {
            email: customer_email ?? undefined,
            name: customer_name,
            metadata: { student_id: targetStudentId },
          }, reservation_id);
        } catch (error) {
          // Stripe rejected the email before creating a Customer. A corrected
          // request may start a new operation. Keep the reservation for errors
          // where Stripe may have processed the create.
          if (!(error instanceof Stripe.errors.StripeInvalidRequestError) || error.code !== 'email_invalid') {
            throw error;
          }
          const { error: releaseError } = await supabaseService
            .from('student_payment_customer_setups')
            .delete()
            .eq('student_id', targetStudentId)
            .eq('id', reservation_id);
          if (releaseError) {
            console.error('[payment-methods] Failed to release rejected Customer setup', releaseError);
            return json({ error: 'Failed to create billing record' }, 500);
          }
          return json({ error: 'The payment email address is invalid' }, 400);
        }
        if (!customer) {
          return json({ error: 'Payment setup is in progress. Try again shortly.' }, 503);
        }

        const { data: linkedCustomerId, error: linkError } = await supabaseService
          .rpc('service_complete_student_payment_customer', {
            p_student_id: targetStudentId,
            p_reservation_id: reservation_id,
            p_stripe_customer_id: customer.id,
          });
        if (linkError || typeof linkedCustomerId !== 'string') {
          console.error('[payment-methods] Failed to link Stripe Customer', linkError);
          return json({ error: 'Failed to create billing record' }, 500);
        }
        customerId = linkedCustomerId;
      }

      // Create a SetupIntent for card verification (no charge)
      // This is Stripe's recommended way to save payment methods
      const setupIntentMetadata: Record<string, string> = {
        student_id: targetStudentId,
      };
      
      // Add registration token to metadata if this is a registration flow
      if (isRegistrationFlow && registrationToken) {
        setupIntentMetadata.registration_token = registrationToken;
      }
      
      const setupIntent = await stripe.setupIntents.create({
        customer: customerId,
        payment_method_types: ['card'],
        metadata: setupIntentMetadata,
      });

      return json({
        client_secret: setupIntent.client_secret,
        setup_intent_id: setupIntent.id,
      });

    } else if (action === 'set_default') {
      if (!paymentMethodId) {
        return json({ error: 'paymentMethodId required for set_default action' }, 400);
      }

      // Verify the payment method belongs to the target student
      const { data: paymentMethod, error: pmError } = await supabaseService
        .from('student_payment_methods')
        .select('*')
        .eq('id', paymentMethodId)
        .eq('student_id', targetStudentId)
        .maybeSingle();

      if (pmError || !paymentMethod) {
        return json({ error: 'Payment method not found or unauthorized' }, 404);
      }

      // Unset all other default payment methods for this student
      await supabaseService
        .from('student_payment_methods')
        .update({ is_default: false })
        .eq('student_id', targetStudentId);

      // Set this one as default
      const { error: updateError } = await supabaseService
        .from('student_payment_methods')
        .update({ is_default: true })
        .eq('id', paymentMethodId)
        .eq('student_id', targetStudentId);

      if (updateError) {
        console.error('[payment-methods] Error setting default:', updateError);
        return json({ error: 'Failed to set default payment method' }, 500);
      }

      // Update Stripe's default payment method
      const { data: billing } = await supabaseService
        .from('students_billing')
        .select('stripe_customer_id')
        .eq('student_id', targetStudentId)
        .maybeSingle();

      if (billing?.stripe_customer_id) {
        try {
          await stripe.customers.update(billing.stripe_customer_id, {
            invoice_settings: {
              default_payment_method: paymentMethod.stripe_payment_method_id,
            },
          });
        } catch (stripeError: unknown) {
          const msg = stripeError instanceof Error ? stripeError.message : String(stripeError);
          console.error('[payment-methods] Failed to update Stripe default payment method:', msg);
          // Don't fail the request - DB update succeeded, webhook can sync later
        }
      }

      return json({ success: true, message: 'Default payment method updated' });

    } else if (action === 'delete') {
      if (!paymentMethodId) {
        return json({ error: 'paymentMethodId required for delete action' }, 400);
      }

      // Verify the payment method belongs to the target student
      const { data: paymentMethod, error: pmError } = await supabaseService
        .from('student_payment_methods')
        .select('*')
        .eq('id', paymentMethodId)
        .eq('student_id', targetStudentId)
        .maybeSingle();

      if (pmError || !paymentMethod) {
        return json({ error: 'Payment method not found or unauthorized' }, 404);
      }

      // Prevent deletion of the default payment method
      if (paymentMethod.is_default) {
        // Check if there are other payment methods
        const { data: otherMethods, error: countError } = await supabaseService
          .from('student_payment_methods')
          .select('id')
          .eq('student_id', targetStudentId)
          .neq('id', paymentMethodId);

        if (countError) {
          return json({ error: 'Failed to check other payment methods' }, 500);
        }

        if (!otherMethods || otherMethods.length === 0) {
          return json({ error: 'Cannot delete the only payment method. Please add another payment method first.' }, 400);
        }

        return json({ error: 'Cannot delete default payment method. Please set another payment method as default first.' }, 400);
      }

      // Get customer ID for detaching from Stripe
      const { data: billing, error: billingError } = await supabaseService
        .from('students_billing')
        .select('stripe_customer_id')
        .eq('student_id', targetStudentId)
        .maybeSingle();

      if (billingError || !billing) {
        return json({ error: 'Billing record not found' }, 404);
      }

      // Detach payment method from Stripe customer
      try {
        await stripe.paymentMethods.detach(paymentMethod.stripe_payment_method_id);
      } catch (stripeError: unknown) {
        const msg = stripeError instanceof Error ? stripeError.message : String(stripeError);
        console.error('[payment-methods] Stripe detach error:', msg);
        // Continue even if Stripe detach fails - the webhook might have already handled it
      }

      // Delete from database (webhook will also try, but that's idempotent)
      const { error: deleteError } = await supabaseService
        .from('student_payment_methods')
        .delete()
        .eq('id', paymentMethodId)
        .eq('student_id', targetStudentId);

      if (deleteError) {
        console.error('[payment-methods] Error deleting payment method:', deleteError);
        return json({ error: 'Failed to delete payment method' }, 500);
      }

      return json({ success: true, message: 'Payment method deleted' });

    } else if (action === 'verify_payment_method') {
      if (typeof setupIntentId === 'string' && setupIntentId) {
        const persisted = await persistSucceededSetupIntent({
          stripe,
          supabaseService: supabaseService as unknown as PersistDb,
          studentId: targetStudentId,
          setupIntentId,
        });
        if (persisted.verified) {
          return json({
            verified: true,
            message: 'Payment method verified',
          });
        }
        if (!persisted.retryable) {
          return json({
            verified: false,
            code: persisted.code,
          });
        }
      }

      // Verify that student has at least one payment method
      const { data: paymentMethods, error: pmError } = await supabaseService
        .from('student_payment_methods')
        .select('id')
        .eq('student_id', targetStudentId)
        .limit(1);

      if (pmError) {
        return json({ error: 'Failed to verify payment method' }, 500);
      }

      if (!paymentMethods || paymentMethods.length === 0) {
        // Stripe's webhook may still be persisting a successfully attached
        // payment method. The registration client polls this expected state.
        return json({ verified: false, code: 'webhook_pending' });
      }

      return json({
        verified: true,
        message: 'Payment method verified',
      });

    } else {
      return json({ error: 'Invalid action. Use "create_setup_intent", "set_default", "delete", or "verify_payment_method"' }, 400);
    }

  } catch (e: unknown) {
    sentry.captureException(e);
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[payment-methods] error', msg);
    return json({ 
      error: 'payment_methods_error', 
      message: msg 
    }, 500);
  }
});
