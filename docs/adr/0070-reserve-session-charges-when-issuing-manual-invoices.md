---
status: accepted
---

# Reserve Session charges when issuing a manual invoice

AdminStaff can include custom charges and linked Student Sessions in one Manual invoice. A linked line uses the existing session estimate as a starting amount. Staff can override that amount, and the confirmed amount satisfies the Session billing obligation. Custom lines leave Session billing eligibility alone.

An editable draft leaves Sessions available for automatic invoicing. Issue and Charge reserve eligible Sessions before any Stripe invoice write. Every issuer must compete for the same reservation. Finalized invoice lines replace the reservation in the same database transaction. An unresolved Stripe outcome holds the reservation for reconciliation because a duplicate bill is harder to correct than a delayed bill.

Standalone Stripe Dashboard invoices are imported by verified billing customer ID for invoice history. Import leaves session links empty and does not replay billing automations for invoices already issued outside Altitutor.
