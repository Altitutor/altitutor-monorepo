# Preserve in-person contact intake independently of identity

DEV-210 prioritizes completed trial/subsidy bookings and In-person registration while retaining the existing single-owner messaging contacts and one-Student-per-login model.

Accept duplicate contact emails and phones as separate booking intake. Matching details are staff review hints, never authority to select an existing Student or Parent, merge people or disclose their records. Preserve submitted contact details through registration. Existing canonical phone owners retain messaging ownership; omitted shared numbers and their submitted roles appear in Student alerts. A new family sharing one unused number retains it on the Parent. Alert-only numbers do not automatically become SMS recipients.

A login email may differ from the family contact email. Check new-login eligibility at the Student details step before payment, and recheck on completion for races. Existing linked accounts retain their credentials. Server-authorized registration metadata selects exactly the bearer-authorized Student; generic Auth email matching must not claim public intake records. This avoids redesigning the household access model while accepting shared contact details.

Validate and normalize phone input consistently at the form step and HTTP boundary. Use a six-character new-password policy consistently, including reset and invite copy. Keep final authorization, payment and capacity revalidation; transient failures must preserve the form and support retry.

Public/self-service trials and subsidy interviews use active admin shifts fully covering the appointment, sharing capacity across distinct free assigned active staff. Ignore opening hours, weekly availability, capability flags and blockouts. Keep Adelaide date handling, configured notice/gaps, duration-spaced starts, atomic staff claims/holds and authorized reschedule self-exclusion. Manual AdminStaff meeting overrides remain as specified in ADR 0062. Drafting retains its schedule rules. Existing capability columns remain compatible data and are not consulted for these two session types.

Admin meeting booking captures newly added Students, explicit or new Parents and requested Subjects atomically under active AdminStaff authorization. This intake path applies the same shared-contact policy; a later Parent failure cannot leave a partially created family. Direct reservation RPC calls are limited to active AdminStaff; Student/Tutor writes remain behind authenticated HTTP routes using the service client.
