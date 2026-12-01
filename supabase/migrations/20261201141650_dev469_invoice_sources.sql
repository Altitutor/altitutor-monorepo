ALTER TYPE public.invoice_billing_source ADD VALUE IF NOT EXISTS 'stripe_dashboard';
ALTER TYPE public.invoice_billing_source ADD VALUE IF NOT EXISTS 'admin_manual';
