# Altitutor domain glossary

## Student relationships

- **Contact submission** — The contact details a person supplies during booking or In-person registration. Family members may share these details; a match suggests review and does not establish identity or change who can access an existing record.

- **Login email** — The email address used to sign into a person's Altitutor account. It may differ from their family's contact email; one Student login does not represent multiple children.


- **Student merge** — An administrator-confirmed consolidation of records that represent the same person into one retained Student, preserving their history and explicitly resolving conflicting details. Matching names or contact details suggest review but do not establish that two records represent the same person.
  _Avoid_: Automatic deduplication, deleting a duplicate

- **Retained Student** — The Student whose identity continues after a Student merge and brings together the confirmed person's relationships and history. The choice of retained Student is separate from the choice of retained login or customer used for future billing.

- **Retained login** — The single authentication account selected to provide Student access after a Student merge, including its already connected Sign-in methods. Other accounts lose access to the merged Student without losing unrelated roles; moving a Sign-in method between accounts is a separate, student-assisted process.

- **Student** — A person known to Altitutor whose identity, contact details, communication history, notes, and financial history are shared across their relationship modes. A Student does not become a different record when a relationship mode starts or ends.
  _Avoid_: Online student record, in-person student record, student account status

- **Student relationship mode** — An independent way a Student engages with Altitutor: through tutor-led in-person services or an online Product app. A Student may have either mode, both modes concurrently, or neither while transitioning between them.
  _Avoid_: Student type, online-versus-in-person classification, conversion

- **Student directory view** — A saved presentation of the shared Student directory for a relationship mode or for In-person onboarding work. In person and Online may overlap; the Trial view retains the full onboarding queue, including family enquiries without a Student and registered Students with unresolved onboarding actions.
  _Avoid_: Mutually exclusive Student types, trial-status-only queue

- **Student relationship status** — The lifecycle state of one Student relationship mode. Online and in-person statuses change independently; no single global Student status represents both relationships.
  _Avoid_: Student status, account status, global active status

- **In-person trial** — The prospective in-person relationship that begins when a Student books a tutor-led trial. It remains distinct from an active in-person relationship even if the trial has already occurred, until Altitutor accepts the Student for ongoing tutoring.
  _Avoid_: In-person prospect, global trial student, subscription trial

- **In-person registration** — The Altitutor Student Online registration process offered after an attended In-person trial, in which the Student or parent confirms details, intended subjects, availability, billing information, and account access. It may establish account access without an Account invite; completing it changes the in-person relationship from `TRIAL` to `ACTIVE`, whether or not the Student has a current class placement.
  _Avoid_: Account registration, online signup, class enrolment

- **In-person registration link** — The durable bearer-authorized entry point for one Student's In-person registration. Re-sending reuses the same link; while registration is pending it authorizes the journey, and afterward it resolves to a minimal completed, unavailable, or revoked state independently of Account invites.
  _Avoid_: Invite link, account invite, expiring registration token

- **Active in-person relationship** — An ongoing tutor-led relationship established by completed In-person registration. It remains active while a Student is awaiting subjects, has no current class placement, or has only future class enrolments; it ends only through explicit discontinuation.
  _Avoid_: Currently enrolled student, student with classes, inactive student, paused student

- **Discontinued in-person relationship** — An in-person relationship explicitly ended by Altitutor after its class enrolments and future sessions are resolved. It may later return to `ACTIVE` through re-enrolment of the same Student and the same in-person relationship; returning does not create a replacement Student or a second permanent relationship. The reason a period ended—such as withdrawing midway or completing Year 12—is historical context, not a different lifecycle status or a permanent classification of the Student.
  _Avoid_: Inactive student, archived Student, deleted Student

- **Subject prerequisite** — The optional subject that precedes a subject in the end-of-year progression. Several subjects can follow the same prerequisite.
- **End-of-year rollover** — An AdminStaff-initiated review of subject progression for active in-person Students. The source year determines which class enrolments are considered. AdminStaff confirm the next subjects for each progression before applying the next year's subject assignments; class placement remains a separate action.

- **Online product signup** — A Product app's product-specific process for establishing an online relationship with a Student. Completing the signup activates that online relationship; creating an auth user or an incomplete Student profile does not.
  _Avoid_: Account creation, In-person registration, first login

- **Student deletion** — An AdminStaff action that hides a Student from normal directories, blocks Student access and new activity, and retains the Student and all history. Existing services must be resolved first. The Student's released contact details can belong to a new person without transferring history. The original login or an AdminStaff restore can make the same Student available again without reclaiming those details or recreating ended services. This is separate from discontinuing an In-person relationship, Product account deletion and Student merge.
  _Avoid_: Permanent Student deletion, discontinuation

- **Online product relationship** — A Student's relationship with one online SaaS product, such as Altitutor UCAT or the future Altitutor Student Online SaaS offering. Each product relationship has an independent lifecycle; using Altitutor Student Online as the portal included with in-person tutoring does not create an online SaaS relationship.
- **Product account deletion** — A Student's request to end their account in one Product app. It closes that Online product relationship, removes that product's learning data, and removes their login only when no other relationship needs it, while the Student and their invoicing and attendance records remain. A later signup with the same email reopens that product on the same Student without restoring the deleted learning data.
  _Avoid_: Deleting the Student, account deactivation
- **StudentWeb portal access** — Permission for an authenticated identity linked to a Student identity to enter StudentWeb. It is intentionally broader than any one in-person relationship, Online product relationship, subscription, or entitlement. Which onboarding or landing experience StudentWeb presents may later depend on those relationships, but that classification is not part of the portal-access decision.
- **Portal onboarding classification** — A future StudentWeb presentation decision that may distinguish in-person, online, UCAT-origin, or combined relationships after portal access is established. It must not be inferred in the session request boundary or used as an authorization substitute.
- **Session request boundary** — The Next.js middleware/proxy responsibility that refreshes and verifies the Supabase session, propagates every auth cookie and required no-cache header, and performs only cookie-evidenced redirects. It does not query Postgres for portal roles, relationships, signup progress, or entitlements.
- **Portal access resolver** — A caller-authenticated, app-scoped database read performed by the initial protected Server Component boundary. It returns the minimum routing and hydration facts for one portal in one round trip. It is a user-experience gate; API authorization, RPC checks, and RLS remain authoritative for protected data and mutations.
  _Avoid_: Global online status, Product app access, online Student type
- **Altitutor UCAT** — Canonical customer-facing name for the online product identified in code and data as `UCAT_WEB`; do not display “UCATWeb” or “UCAT Web”.
- **Altitutor Student Online** — Canonical customer-facing name for the online product identified in code and data as `STUDENT_WEB`; do not display “StudentWeb” or “Student Web” when referring to the online product.

- **Online product relationship record** — The explicit record created when a Student completes a Product app's signup. There is at most one record per Student and Product. It is not inferred from subscription rows, subject access, authentication, or onboarding timestamps; those describe related but independent concerns. Altitutor UCAT creates this record on completed UCAT signup and does not automatically close it after a test sitting.
  _Avoid_: Subscription-as-membership, inferred online student, signup flag

- **In-person relationship storage** — The Student's single optional in-person relationship is stored directly on `students` through the nullable `status` column and its lifecycle metadata. `NULL` means no in-person relationship. The column is the sole source of truth and is explicitly documented and presented by application interfaces as in-person status; it is not a global Student status.
  _Avoid_: Global Student status, duplicate relationship table, non-null online-only status

- **Online relationship storage** — Online product relationships are stored in a child table with one record per Student and Product because a Student may use multiple Product apps. Subscription, entitlement, engagement, and preparation-cycle state remain separate from this relationship record.
  _Avoid_: `ucat_status` on students, one product column per app, subscription-derived relationship

- **Online product entitlement** — The access level currently granted within an Online product relationship, such as Altitutor UCAT free or a paid plan. Entitlement and subscription state may change without activating or ending the Student's relationship with the Product app.
  _Avoid_: Online student status, student lifecycle, active Student

## In-person acquisition and onboarding

- **In-person enquiry** — An identifiable person's expressed interest in tutor-led tutoring, including a parent enquiring on a child's behalf before any trial is booked. Anonymous marketing activity is not an In-person enquiry.
  _Avoid_: Website visit, trial booking

- **In-person onboarding journey** — One enquiry and progression towards ongoing tutoring for a prospective or returning Student. A genuine return after closure begins a new journey while preserving the same Student identity and the outcome of the earlier journey; rescheduling or silence within an open journey does not begin another journey.
  _Avoid_: New Student record, permanent relationship status

- **In-person conversion** — The first attended ongoing tutoring session in an In-person onboarding journey that is covered by a paid invoice, including a zero-value subsidy invoice marked paid. Both payment and attendance must be established for the corresponding session; an earlier paid invoice for a missed or cancelled session does not prevent later conversion.
  _Avoid_: Registration conversion, invoice payment alone

- **In-person onboarding queue** — The shared adminstaff queue for progressing In-person onboarding journeys, with individual actions optionally assigned to staff. Responsibility arrangements may change with operational practice and are distinct from the Student's lifecycle stage.
  _Avoid_: Fixed stage ownership

- **Onboarding follow-up action** — A staff action surfaced within the In-person onboarding queue when progression or communication requires attention. Its deadline follows an editable action-specific policy or an explicitly agreed next-contact date; creating the action does not send an automated text to staff or the family.
  _Avoid_: Automated follow-up message, staff SMS reminder

- **Returning in-person enquiry** — Renewed interest after a closed In-person onboarding journey. An attended trial satisfies the trial requirement for later journeys, which proceed directly to class placement at adminstaff discretion without a fixed elapsed-time rule.
  _Avoid_: Two-year trial expiry, mandatory repeat trial

- **Initial class placement** — Booking at least one agreed ongoing class for a Student. Unplaced requested subjects remain outstanding actions even after initial placement or In-person conversion.
  _Avoid_: All subjects placed, onboarding complete

- **Enrolment action completion** — Enrolment in at least one class for every agreed subject in an In-person onboarding journey. The action completes from the actual class enrolments; a note or partial placement does not fulfil it.
  _Avoid_: First class added, manually completed placement task

- **First onboarding check-in** — The first completed Check-in session for an In-person onboarding journey with the Student, their parent or parents, or both, due on or before the first occasion a class reaches its third attended session in that journey. Attendance is counted separately within each class, not summed across subjects; an ordinary message exchange does not by itself fulfil this milestone.
  _Avoid_: First message reply, registration confirmation

- **In-person onboarding completion** — Resolution of the first onboarding check-in and all outstanding onboarding actions after In-person conversion. Conversion alone does not remove a Student with outstanding actions from the onboarding queue.
  _Avoid_: First payment, initial class placement

- **Family enquiry** — An enquiry on behalf of children who are not yet individually identified. It remains visible until it can be linked to individual children's In-person onboarding journeys, which retain the shared communication and original enquiry date. Known siblings may be captured in one enquiry and progress independently, including attending the same or different trials.
  _Avoid_: One Student per parent contact, anonymous marketing lead

- **Trial form completion** — Submission by adminstaff during the trial session of a Form with the Trial session purpose on behalf of the Student, linked to that Student and session; each participating Student requires their own response. It is distinct from trial attendance and In-person registration, and a missing response remains a staff recording requirement even after registration.
  _Avoid_: Trial attendance, registration completion

- **In-person registration progress** — Whether an unfinished In-person registration is before or after verified billing setup. Billing setup completion remains distinct from completion of the whole registration journey and from invoice payment.
  _Avoid_: Current registration screen, registration complete, invoice paid

- **Registration billing setup completion** — Verified satisfaction of the payment-method requirement in In-person registration, through a newly added payment method or an existing usable method accepted by the registration flow. Merely viewing the billing step does not fulfil this milestone.
  _Avoid_: New card required, billing screen viewed, invoice payment

- **Registration link sent** — A successful send of an In-person registration link to the Student or a linked parent. Generating the link or attempting an unsuccessful send does not fulfil the milestone; the recipient and subsequent follow-ups remain part of the communication history.
  _Avoid_: Link generated, message queued

- **Suggested in-person enquiry** — A captured communication identified as possible new tutoring interest and awaiting staff confirmation before entering an In-person onboarding journey or conversion reporting. Existing linked conversations continue independently of this confirmation.
  _Avoid_: Automatically confirmed lead, every incoming email

- **Historical onboarding journey** — An In-person onboarding journey already underway when funnel tracking begins, reconstructed from available evidence for operational follow-up. Missing enquiry dates remain unknown and these journeys are distinguishable from the post-launch conversion baseline.
  _Avoid_: Assumed enquiry date, complete historical funnel

- **Unresolved in-person enquiry** — Interest in tutor-led services for which progression or intentional withdrawal has not yet been established. Non-response alone does not establish intentional abandonment.
  _Avoid_: Discontinued by silence, assumed withdrawal

## UCAT acquisition and conversion

- **Founder access pass** — An administrator-issued free introductory period on a new UCAT subscription. Redemption requires a payment card; the selected plan charges automatically after the free period unless cancelled. Previously redeemed no-card passes retain their original expiry terms.
  _Avoid_: No-card gift, referral gift

- **Founder offer redemption** — The confirmed grant of one administrator-issued access pass or application of one founder discount to a newly started subscription. Previewing a code or reserving a checkout place is not a redemption, and a redemption alone is not a Paid acquisition conversion.

- **Founder checkout reservation** — A temporary hold on a capped founder offer while a Student completes payment checkout. The place remains held until checkout completes or is confirmed unable to complete.

- **Founder discount** — An administrator-issued percentage reduction from the applicable eligible subscription price, retained while that subscription continues and lost when it ends. It does not freeze the underlying price and cannot be combined with another promotional discount.
  _Avoid_: Lifetime price lock, permanent account discount

- **Observed acquisition attribution** — The first measurable campaign context through which a Student reached Altitutor UCAT, such as a tagged Reddit link or business-card QR code. It is immutable first-touch evidence and remains distinct from what the Student remembers or reports.
  _Avoid_: Marketing source, latest touch, self-reported source

- **Self-reported acquisition source** — One or more channels a Student says first made them aware of Altitutor UCAT during Online product signup. It records the Student's recollection, including uncertainty, without replacing Observed acquisition attribution.
  _Avoid_: Observed source, UTM source, inferred source

- **Paid acquisition conversion** — The first successful positive-value subscription payment for a Student's Altitutor UCAT subscription. Creating an account, beginning checkout, provisioning a trial, receiving a referral-funded period, or activating unpaid access is not a Paid acquisition conversion.
  _Avoid_: Checkout completion, subscription provisioning, trial activation, Unlimited entitlement

- **Subscription cancellation scheduled** — A Student's recorded intent to end a subscription at a future billing boundary while paid entitlement remains available until that boundary.
  _Avoid_: Subscription cancelled, access ended

- **Subscription cancelled** — The terminal subscription state after Stripe ends the subscription and its paid entitlement. It is distinct from a scheduled cancellation that has not yet taken effect.
  _Avoid_: Cancellation requested, cancellation scheduled

- **UCAT preparation cycle** — The period in which a Student is preparing for a particular UCAT sitting, identified by a test year and optionally a test date. Passing the test date ends that preparation cycle but does not end the Altitutor UCAT relationship, close the account, remove free access, or erase attempts and study history. A Student may later prepare for another sitting.
  _Avoid_: UCAT account lifecycle, discontinued UCAT student, expired online student

- **In-person Students view** — The AdminWeb operational view for Students with an In-person trial, Active in-person relationship, or historical Discontinued in-person relationship. Its default list contains `TRIAL` and `ACTIVE` relationships; `DISCONTINUED` relationships remain available through a status filter. It excludes online-only Students by default, while command-palette search also includes Students with an active Online product relationship. A discontinued in-person relationship does not exclude a Student whose Online product relationship remains active. Deleted Students are excluded.
  _Avoid_: All Students page, Student type list, students table

- **Online Students view** — The AdminWeb operational view for Students with an Online product relationship. It focuses on Product app, entitlement, subscription, engagement, invoices, and preparation-cycle information rather than classes and attendance. A Student with both relationship modes appears in both operational views.
  _Avoid_: Separate online Student records, UCAT subscribers list, mutually exclusive student list

## Customer communication

- **Shared admin mailbox** — Altitutor's company correspondence at `admin@altitutor.com`, available to all active AdminStaff. It has one shared set of messages, read states and folders regardless of which mail client a staff member uses.
  _Avoid_: Separate admin-web inbox, per-staff copy of admin mail

- **Email thread responsibility** — The responsibility of one assigned AdminStaff for an email thread's next staff reply, independent of read state. Incoming follow-ups preserve it until any staff member replies; a later incoming email is unassigned until explicitly assigned again.
  _Avoid_: Personal unread status, permanent thread ownership

- **Email context link** — The association of an email thread with the particular Student or Parent whose correspondence history it belongs to. A unique direct participant match establishes that person's link automatically, using profile addresses and already-linked shared Contact addresses. A reviewed email-participant mapping takes precedence; ambiguous owners require review. Linking a child requires an explicit decision rather than inheriting every conversation from their Parent.
  _Avoid_: Household email roll-up, all children's email history

- **Staff email signature** — The actual replying AdminStaff member's sign-off on routine correspondence sent using the Shared admin mailbox's common Altitutor Admin identity. It identifies the author without creating a personal mailbox or changing the reply destination.

- **Core operational email** — A tutoring-service message such as an enrolment confirmation, absence acknowledgement or invoice notification that belongs in shared correspondence history as well as the directly relevant business records. Shared identity emails and UCAT campaign emails retain their separate domain workflows.

- **Account invite** — A single-use credential that lets a person without an Altitutor User create and link one. It is independent of an In-person registration link, even when account creation is offered within In-person registration.
  _Avoid_: Registration link, password reset, online signup

- **Booking management link** — The durable bearer-authorized entry point for one trial session or subsidy interview. Re-sending or rescheduling reuses the same link; while the booking is actionable it authorizes management, and afterward it resolves to a minimal read-only cancelled or completed state independently of its internal identity.
  _Avoid_: Session ID link, booking confirmation token, registration link

- **Shared identity email** — A required security or account-access message emitted by Altitutor's shared authentication system, such as email confirmation, invitation, magic-link sign-in, password reset, email change, or reauthentication. It is branded as Altitutor rather than as a Product app because the same authentication system serves multiple Altitutor application surfaces.
  _Avoid_: UCAT Auth email, Product-authored email

- **Email brand profile** — The customer-facing identity applied to a shared Altitutor email presentation, including the displayed brand, supporting descriptor, sender identity, reply destination, and footer. Altitutor and Altitutor UCAT are distinct profiles of one presentation system rather than independent email designs.
  _Avoid_: Separate email theme, copied Product template

- **Invoice notification email** — An Altitutor-authored message that tells the configured Student and parent recipients that a core tutoring invoice is ready and links to the Stripe-hosted invoice and PDF. It is not itself the invoice; Stripe remains authoritative for the invoice document, payment collection, and invoice state.
  _Avoid_: Invoice, Stripe invoice email, payment receipt

- **Staff-authored email introduction** — Optional staff-written context inserted near the beginning of a canonical Altitutor email. It supplements rather than replaces the message's required action, canonical link, expiry or security guidance, branding, and support information.
  _Avoid_: Custom email template, full-body override, raw HTML message

- **Altitutor transactional email** — A required service message owned by Altitutor's shared identity or core tutoring relationship rather than by a Product app, such as an identity, registration, booking, or invoice notification email. It uses the Altitutor brand profile and a monitored Altitutor reply destination.
  _Avoid_: Product-authored email, noreply email, marketing email

## UCAT customer communication

- **Primary email action** — The single most useful next action an optional Altitutor UCAT email asks a student to take, based on the reason for that message and the student’s current preparation state. An upgrade or referral is primary only when it is the genuinely relevant next step.
  _Avoid_: Primary CTA, conversion CTA, sales action

- **Contextual commercial prompt** — An invitation to choose Unlimited or refer a friend that follows observed product friction or a positive value moment. It supports retention and conversion without displacing a more useful preparation action.
  _Avoid_: Upsell blast, generic promotion, sales nudge

- **Named email author** — A real Altitutor person presented as the author of a message they genuinely own or have approved, with replies monitored by that person or their team. Automated personalisation never invents or randomly rotates an author. Matt authors onboarding, UCAT teaching, and founder-led commercial messages.
  _Avoid_: Sender persona, rotating tutor signature

- **Product-authored email** — An automated message based on a student’s Altitutor UCAT activity, presented transparently as communication from Altitutor UCAT and signed by Matt and the Altitutor UCAT team. Results, score estimates, weekly reviews, and study-plan guidance use this authorship.
  _Avoid_: Personal tutor email, system notification

- **Formal account email** — A billing, security, access, or other administrative message sent by Altitutor without a tutor-style personal signature.
  _Avoid_: Coaching email, marketing email

- **Initial UCAT familiarity** — A student’s self-described UCAT experience when they complete onboarding: new, familiar, or experienced. It is persisted as onboarding context and personalises the introductory teaching series and which Question-interface tutorial they receive; later activity does not silently rewrite it.
  _Avoid_: Ability level, current proficiency, inferred experience

- **Progress-guidance campaign** — A lifecycle campaign prompted by a student’s observed practice, results, or preparation gaps. It recommends a useful next step from current evidence and remains separate from the familiarity-based onboarding series.
  _Avoid_: Adaptive onboarding, inferred familiarity campaign, weakness marketing

- **Email-worthy value** — New teaching, newly available progress information, or a useful next action the student has not effectively completed already. Optional email is sent only when it provides this value; completing an activity alone is not sufficient.
  _Avoid_: Activity notification, redundant result reminder, engagement for engagement’s sake

- **Familiarity-scoped teaching series** — The introductory email curriculum personalised from the student’s Initial UCAT familiarity. It teaches useful UCAT concepts and connects them to relevant Altitutor tools; it is not a sequence of generic product prompts or completion congratulations.
  _Avoid_: Onboarding drip, feature tour, activation reminders

- **Introductory UCAT curriculum** — Four sequenced teaching themes shared across the familiarity paths: establish a starting point, learn a high-value technique, improve timing and decisions, and turn evidence into a practical study plan. Each path uses materially different teaching, examples, and actions while sharing campaign orchestration.
  _Avoid_: Twelve independent campaigns, lightly personalised template

- **Introductory teaching cadence** — The Introductory UCAT curriculum is sent on days 0, 2, 5, and 9 after onboarding to students who opted into lessons and tips. The first lesson is also the personal welcome. A higher-priority message delays a lesson so optional emails do not compete.
  _Avoid_: Daily drip, separate generic welcome

- **Optional email collision** — Two optional messages becoming eligible close together. The message with the more time-sensitive Email-worthy value is sent and the other is delayed; outside the introductory period, lifecycle communication is normally limited to about one optional email per week.
  _Avoid_: Email blast, simultaneous sends

- **Upgrade invitation** — An offers-consented message to a Free student after demonstrated access friction or consistent practice. A quota-friction variant becomes eligible 24 hours after a quota is reached if the student remains Free; a positive-consistency variant becomes eligible after 10 or more submitted questions on at least two days within seven days. The variants share a 30-day cooldown.
  _Avoid_: Generic upgrade blast, premature upsell

- **Positive-consistency signal** — Recent practice used only to decide whether the Accountability Pricing message is relevant. The message explains generally that Unlimited becomes cheaper through eligible practice days; it does not expose detailed activity or claim that Free-plan practice has already earned a discount.
  _Avoid_: Personalised savings projection, earned Free discount

- **Referral invitation** — An offers-consented message to an Unlimited student who has experienced meaningful product value: at least seven days of Unlimited and either a first score estimate or practice on at least three days. It is not sent while another referral invitation or reward is in progress. Repeat eligibility requires renewed activity after a 60-day cooldown.
  _Avoid_: Immediate post-upgrade referral, referral blast

- **Email-safe product card** — A purpose-built email visual that presents a small amount of student or product information using broadly supported email HTML and CSS. Important meaning remains available as live text and the visual includes useful alternative text.
  _Avoid_: Embedded app component, screenshot of personal data

- **Product email screenshot** — A static image captured from a controlled product-preview surface for teaching or product-news messages. It illustrates the interface without carrying personalised information and never contains meaning available only in the image.
  _Avoid_: Live UI embed, decorative dashboard collage

- **Founder email signature** — Matt’s text-based personal sign-off on messages he authors. Founder-authored email does not use Matt’s photograph.
  _Avoid_: Founder portrait, simulated handwritten signature

- **UCAT campaign control centre** — The `admin-web` operational front door for UCAT campaigns. It exposes global and campaign pause controls, dry-run state, eligibility and delivery summaries, recent failures, previews, and links to specialist analysis; it is not initially a campaign content editor.
  _Avoid_: Email builder, analytics warehouse, Resend replacement

- **Campaign effectiveness** — The downstream change associated with an email programme or experiment, measured in PostHog through meaningful preparation, retention, Unlimited conversion, or referral outcomes. Delivery and click rates diagnose the journey but are not success by themselves.
  _Avoid_: Open rate, click performance

- **Email delivery health** — Resend’s operational evidence about whether messages were accepted, delivered, bounced, complained about, or suppressed. It is investigated in Resend rather than reproduced as a complete deliverability platform in Altitutor.
  _Avoid_: Campaign effectiveness, engagement

- **Lifecycle programme holdout** — A deterministic 10% user-level group that does not receive the new optional behavioural campaigns during the initial eight-week measurement period. One stable assignment measures the programme’s combined incremental effect without introducing per-campaign experimental complexity; transactional email and product-news broadcasts are excluded.
  _Avoid_: Random suppression on every send, campaign-by-campaign holdout maze

- **Weekly preparation review** — A weekly-progress-consented Sunday-afternoon summary for a student who submitted at least 10 questions or completed a set or mock during the preceding week. It presents newly aggregated activity, includes a score-estimate change only when available, offers one evidence-grounded observation, and points to one fresh preparation action without an automatic commercial pitch.
  _Avoid_: Inactivity warning, weekly sales email, result-page reminder

- **First score-estimate message** — A one-time weekly-progress-consented message sent within 24 hours of the first evidence-gated score estimate. The estimate appears inside the email, not its subject or preheader, and is explained plainly as a starting point rather than a test-day verdict; confidence and model mechanics are not taught in the email. Its action opens the student’s broader progress trajectory and it carries no commercial prompt.
  _Avoid_: Score alert, confidence lesson, predicted test-day score

- **Study-planning lesson** — The fourth Introductory UCAT curriculum lesson, teaching why a useful UCAT plan balances sections, timing, and representative evidence before showing how Altitutor replans weekly. Its action is Build your Study plan when none exists and See this week’s plan when one does; recipients are not sent a separate overlapping plan-promotion campaign.
  _Avoid_: Study plan upsell, duplicate plan reminder

- **Gentle restart message** — A weekly-progress-consented message for a student who remains inactive after seven to nine complete days and is outside the introductory series. It offers one small preparation restart, linking to the next Study plan task when available or a short practice setup otherwise. It contains no guilt or commercial prompt and is limited to once every 30 days without an escalating sequence.
  _Avoid_: Win-back sequence, streak-loss warning, “we miss you” email

- **Product-news teaching broadcast** — A product-news-consented, founder-authored Resend broadcast about a material improvement to UCAT preparation. It leads with the student problem, explains what changed and how to use it, includes one controlled product screenshot and one action, and is normally sent no more than monthly. Its scheduled window is recorded so behavioural email can be delayed around it.
  _Avoid_: Release notes, changelog email, feature dump

- **Greenfield campaign launch** — The pre-student UCAT email implementation is replaced by the new campaign model without legacy campaign compatibility, historical backfills, or dual-read behaviour. A global pause remains as an operational safety control, not a migration phase.
  _Avoid_: Legacy campaign migration, staged cohort cutover

## Tutor timetable

- **Scheduled offering** — A bounded timetable configuration that materializes dated Sessions. A Scheduled offering is either a Class with an enrolled cohort or Homework Help with drop-in attendance; both reuse the same recurring and custom schedule machinery.
  _Avoid_: Class when referring to Homework Help, recurrence rule, Session

- **Class** — A stable tutor-led teaching cohort with a shared subject, level, student enrolments, and lifecycle. A Class may meet at multiple scheduled times; its meeting schedule does not define its identity.
  _Avoid_: Weekly time slot, recurring session, timetable entry

- **Homework Help** — A free, subject-independent, tutor-led Scheduled offering open to every active in-person Student. Upcoming occurrences are discoverable without enrolment; a Student becomes attached to a past occurrence only through recorded drop-in participation. Tutors use the Homework Help pay category regardless of attendance count.
  _Avoid_: Homework Help Class, Homework Help Subject, zero-dollar Class

- **Offering type** — The operational kind materialized by a Scheduled offering. `CLASS` requires a Subject and billing type; `HOMEWORK_HELP` requires neither and materializes non-billable Homework Help sessions. It is distinct from both Student billing type and tutor pay category.
  _Avoid_: Billing type, Subject, unrestricted Session type

- **Class cohort label** — An optional staff-authored discriminator such as `A` or `2026 A` that distinguishes Classes sharing a Subject. It contributes to the stable Class name independently of when the Class meets.
  _Avoid_: Schedule summary, weekday label, Class level

- **Class activity status** — Whether a Class is active or inactive as a teaching cohort. Capacity or willingness to accept another enrolment is not a Class lifecycle status.
  _Avoid_: Full Class status, Session status, enrolment capacity

- **Class billing type** — The pricing category chosen for a Class and inherited by its Class sessions from the stated effective date. Earlier Class sessions retain their historical category, and changing it does not revise charges already captured by an invoice.
  _Avoid_: Session type, invoice type, subject price

- **Class effective change** — A change to a Class schedule, Class billing type, or both that begins on a stated date. The current configuration remains authoritative before that date and the upcoming configuration becomes authoritative from that date onward.
  _Avoid_: Immediate overwrite, unlabelled future edit, retroactive Class change

- **Standard class session price** — The total standard price for one Class session, derived from its duration and the applicable Class billing type and Subject rate. It excludes Student-specific subsidies and payment-processing fees.
  _Avoid_: Student charge, hourly rate, invoiced amount

- **Class session** — One dated occurrence of a Class. It may originate from the Class schedule or be explicitly planned, and remains an independently identifiable occurrence when its time or status differs from the surrounding schedule.
  _Avoid_: Class, recurrence rule, weekly time slot

- **Class schedule** — The plan that determines the dated Class sessions for a bounded period. It is either a Recurring class schedule or a Custom class timetable.
  _Avoid_: Class identity, session list

- **Class schedule revision** — The complete Class schedule that applies from a stated date until it is replaced or the Class ends. Revisions preserve how earlier Class sessions were planned and make a future schedule change effective as one coherent decision.
  _Avoid_: Independent slot edit, timeless current rule, overwritten schedule

- **Recurring class schedule** — A Class schedule that repeats one or more weekday, time, and room combinations every week or every two weeks. Its recurrence is anchored to a bounded teaching period rather than expressed as an unrestricted calendar rule.
  _Avoid_: RRULE, monthly recurrence, custom timetable

- **Custom class timetable** — A Class schedule made from explicitly dated Class sessions rather than a repeating pattern.
  _Avoid_: Irregular recurrence, recurring class schedule, RRULE

- **Class display label** — The canonical presentation of a Subject-derived Class name and optional Class cohort label. Short and long variants remain stable when the Class schedule changes; the schedule is shown separately in Class details, chip hover details, and cards.
  _Avoid_: Class name, admin-only label, schedule-generated identity

- **Class session exception** — A Class session deliberately moved, cancelled, or otherwise changed independently of the Class schedule. Later schedule changes preserve the exception unless ADMINSTAFF explicitly resolves it.
  _Avoid_: Schedule change, regenerated session, accidental drift

- **Pristine generated class session** — A future Class session that still matches its originating Class schedule and has no independently authored operational information. It may be replaced or removed when ADMINSTAFF confirms a schedule change; enriched, exceptional, and past Class sessions are preserved.
  _Avoid_: Any future session, historical session, class session exception

- **Calendar cancellation tombstone** — A removed Class session retained temporarily only so subscribed calendar providers can observe its cancellation under the same event identity. It is absent from ordinary product views and is not an active or operational Class session.
  _Avoid_: Active session, visible cancelled session, permanent historical record

- **Venue timezone** — The named timezone used for the venue calendar and as the default for newly authored schedules. It starts at Australia/Adelaide.
  _Avoid_: Server timezone, fixed UTC offset

- **Calendar timezone** — The named timezone a person uses to view scheduled events in their portal. The portal uses the Venue timezone until the person chooses an override.
  _Avoid_: Browser timezone, Study day timezone

- **Class schedule timezone** — The named timezone in which a Class schedule's dates and wall-clock times are defined. New schedules default to the Venue timezone. Each materialized Class session represents an absolute time across daylight-saving changes.
  _Avoid_: Browser timezone, fixed UTC offset, implicit server timezone

- **Tutor onboarding** — The invite-completion journey that establishes a tutor's Tutor credentials, teaching preferences, availability, and Altitutor-specific employment evidence. It does not collect payroll identifiers.
  _Avoid_: Payroll onboarding, employee self setup, tutor profile

- **Payroll setup** — The payroll-provider-owned employee self-setup journey for a tutor's address, tax file number, bank account, and superannuation details. These details are not duplicated in Altitutor application storage.
  _Avoid_: Tutor onboarding, employment profile, payroll fields

- **Calendar subscription** — A tutor-owned, read-only calendar feed containing that tutor's active assigned sessions. Calendar providers poll the subscription so session additions, changes, and cancellations flow through without tutors importing events again.
  _Avoid_: Calendar export, calendar sync, shared calendar

## Core tutoring sessions and billing

- **Session lesson plan** — An optional selection of Topics and catalog resources prepared for one future teaching Session and shared by its assigned Tutors. It describes intended teaching, independently of each Tutor's local Teaching workspace and the confirmed Tutor log.
  _Avoid_: Submitted lesson, required Tutor log, tutor-private plan

- **Teaching workspace** — A Tutor's preparation and teaching space for one Session, containing its selected Lesson resources. It remains distinct from the Session's submitted Tutor log.

- **Lesson resource** — A resource added to a Teaching workspace for intended use in that Session. Its file and Topic are suggestions for the Tutor log until the Tutor confirms learning activity and Student assignments.
  _Avoid_: Taught Topic, submitted Tutor log entry

- **Local lesson document** — A PDF imported or created blank in a Teaching workspace for that Tutor and Session. It may be annotated and explicitly office-printed. It has no catalog or taught-Topic identity; submitting it in a Tutor log creates a separately shared lesson snapshot.
  _Avoid_: Uploaded resource, Student attachment

- **Teaching annotation** — A Tutor's markings on a Lesson resource's worksheet or solutions for one Session, retained on the teaching iPad and accessible to that Tutor after sign-in. Another Tutor or Session has its own markings.
  _Avoid_: Shared resource edit, Student annotation

- **Shared lesson snapshot** — An immutable PDF confirmed with a submitted Tutor log, pairing with its canonical worksheet where one exists. Assigned Students retain access for one year independently of general catalog entitlement; solutions remain private.
  _Avoid_: Live annotation sync, catalog resource grant

- **Classroom display** — The audience-facing presentation of the active worksheet and its live Teaching annotations, following the Tutor's worksheet position and zoom. It presents lesson information outside the resource viewer while keeping the Tutor's solutions private.
  _Avoid_: iPad screen mirror, solutions display

- **Drafting session** — A subject-specific tutoring Session booked independently of a Class. Self-service Drafting is one-to-one; Admin-booked meetings permit flexible participants. The Subject is stored directly on the Session.
  _Avoid_: Drafting Class, subject-independent Drafting session

- **Admin-booked meeting** — A manually scheduled Drafting, Trial, Subsidy interview, Staff interview, Check-in, or Admin meeting. AdminStaff choose participants, time, duration and staff directly; availability warnings are advisory and participant mixes/counts are flexible. Recurring Class, Homework Help and Admin Shift workflows remain separate.

- **Tutor log** — The single record of attendance, learning activity, and notes captured for one completed Session. It distinguishes the staff member who submitted it from the staff member on whose behalf it was recorded.
  _Avoid_: Attendance record, Session completion flag

- **Tutor log submitter** — The authenticated staff member who first committed a Tutor log. The submitter is immutable; when the submitter of a historical Tutor log cannot be proven, it remains unknown rather than inferred.
  _Avoid_: Logged-for staff, attending tutor, most recent editor

- **Tutor log operational attribution** — The Session-assigned staff member on whose behalf a Tutor log is recorded. It may be corrected by ADMINSTAFF and is independent of whether the assigned staff member conducted or received a Check-in.
  _Avoid_: Tutor log submitter, arbitrary staff attribution

- **Tutor log editor** — The authenticated staff member who most recently changed a Tutor log after submission. The latest editor is a convenience projection while each edit remains durably attributable in history.
  _Avoid_: Tutor log submitter, logged-for staff

- **Planned absence** — The recorded expectation that a Student will not attend an original Session. It describes expected attendance, independently of whether the Session remains payable.

- **Absence billing treatment** — The AdminStaff-selected financial treatment of a Planned absence: `charge` retains the original Session billing obligation, `credit` removes it, and `replacement` removes it while assigning a Replacement session. Actual attendance makes that Session payable regardless of its Absence billing treatment.
  _Avoid_: Billing relief, cancellation policy result

- **Absence treatment reason** — The recorded factual explanation for selecting or changing an Absence billing treatment. It supports staff discretion and audit history without automatically determining the treatment.
  _Avoid_: Policy rule, billing eligibility

- **Replacement session** — A separate Session assignment offered to a Student in place of an original Session. The original Session remains intact and has at most one current Replacement session; earlier replacements remain historical when they contain attendance or financial history.
  _Avoid_: Rescheduled session

- **Session billing obligation** — The amount a Student currently owes for one Session under Altitutor's chargeability rules.
  _Avoid_: Invoice status, Session payment

- **Credit note** — An immutable financial document that reduces an amount recorded on a finalised Invoice. When the Invoice has already been paid, the value may become a Customer balance credit rather than reversing the historical Invoice.
  _Avoid_: Manual balance adjustment, edited Invoice

- **Customer balance credit** — Value owed to a Student that remains on their billing ledger and is automatically applied to a future Invoice.
  _Avoid_: Editable credit balance, cash refund

- **Restoration charge** — An append-only charge that restores a Session billing obligation previously reduced by a Credit note.
  _Avoid_: Undo credit, reverse credit note

- **Billing adjustment** — A pending or completed financial operation needed to align an Invoice with a Session billing obligation.

- **Manual invoice** — An Invoice that AdminStaff prepare for a Student. It can include a linked Session charge at a staff-confirmed amount and custom items for other charges.
  _Avoid_: Billing runner invoice, Stripe Dashboard import

## Public web surfaces

- **Marketing site** — The public, search-indexable website served from `altitutor.com`. It presents Altitutor's courses, resources, company information, and acquisition pages; it does not own authenticated learning, booking, checkout, or account workflows.
  _Avoid_: Main site, WordPress site, landing pages

- **Product app** — A user-facing application that owns an authenticated or transactional product workflow, such as the student portal or UCAT practice app. Product apps may have public entry pages, but their product workflows are separate from the Marketing site.
  _Avoid_: Landing site, marketing app

- **User interface preference** — A user-owned, app-scoped choice that changes how a Product app is presented or operated without changing authorization, billing, learning progress, communication consent, or other domain outcomes. Preferences may follow the same authenticated user across devices while remaining independently typed for each Product app.
  _Avoid_: User setting, profile field, domain configuration

- **Push category preference** — A student's product-scoped choice of which kinds of existing inbox notices may also reach their mobile devices. It follows the account across devices; each device separately controls whether it receives pushes.
  _Avoid_: Marketing consent, inbox subscription

## Office printing

- **Office print** — Sending a staff-selected file from admin-web or tutor-web to the physical office printer (FUJ) via the Mac Mini print bridge, as distinct from the browser’s local print dialog.
  _Avoid_: Browser print, window.print, local print

- **Print job** — One durable request to office-print a specific file, with lifecycle from queued through a terminal outcome on the print bridge.
  _Avoid_: Print command, CUPS job (unless referring to the printer subsystem’s own id), print request

- **Print bridge** — The always-on Mac Mini service that pulls print jobs from Supabase and submits them to the local CUPS queue for FUJ.
  _Avoid_: Print server, CUPS share, imessage-bridge

- **Office print window** — The time range of any ACTIVE `ADMIN_SHIFT` session overlapping now. Used when tutor office print access is office hours only. Admins are not limited by this window; closing the window does not cancel in-flight jobs.
  _Avoid_: Opening hours, centre open flag, AltiTutor open (unless explicitly equated in a decision)

- **Tutor office print access** — The organisation setting that controls when tutors may create office print jobs: off, office hours only, or unrestricted. Admins are not subject to this setting; changing it does not cancel in-flight jobs.
  _Avoid_: Printer permission, tutor print mode, print enable flag

## Subject resources

- **Form** — A staff-defined set of questions that can collect structured responses from students, staff, parents, or public respondents. A form may be used for surveys, feedback, check-ins, trial sessions, subsidy interviews, unenrolment, discontinuation, or unsubscribe flows; those are form purposes, not separate product concepts.
  _Avoid_: Survey, questionnaire

- **Subsidy interview application** — The Form response collected while booking a subsidy interview, about that Student. Staff assign it by publishing one Form with the subsidy interview purpose. If no such Form is published, the booking proceeds without a response. It is distinct from Trial form completion, which staff submit during a trial session.
  _Avoid_: Subsidy email, trial form

- **Form response** — One submitted answer set for a specific form version. The respondent and the subject of the response may be different people, such as a parent submitting a response about a student; a response may optionally be linked to one session when collected during that session.
  _Avoid_: Survey result, submission

- **Form answer filter** — A condition on the answer to one specific Form question that selects whole Form responses, preserving their other answers for review and reporting. Each condition specifies how an answer must match; several question conditions must all match.
  _Avoid_: Recorded-by filter, question search

- **Student exit request** — A one-time, staff-initiated request for an authenticated student to submit a form before a scheduled unenrolment or discontinuation. It identifies the student and their final session dates, and becomes inactive when staff resolve the exit manually or the request is no longer applicable.
  _Avoid_: Form response, public form link, unenrolment form

- **Form respondent** — The person or anonymous actor who completes and submits a form response. The respondent may be a student, staff member, parent, public contact, or anonymous visitor.
  _Avoid_: User, participant, submitter

- **Form subject** — The person or operational object that a form response is about. The subject may be the same as the respondent, a different person, or absent for general feedback.
  _Avoid_: Target, related record, entity

- **Form version** — An immutable published definition of a form's questions, options, validation, and conditional display rules. Form responses always belong to the version that was answered; editing a published form creates a new draft or published version rather than changing historical response meaning.
  _Avoid_: Current form JSON, editable published form

- **Form block** — One ordered item in a form version. A block may be an answerable question or non-answering content such as explanatory text with optional link buttons.
  _Avoid_: Page, section, survey element

- **Public form link** — An unguessable link that lets a respondent open a published form without first signing in. Public form links still belong to a form version and may collect respondent contact details when the form requires them.
  _Avoid_: Survey link, public survey, anonymous form URL

- **Form route** — The respondent-facing route for opening and answering a form. Use `/form`, not `/survey`, even when the form's purpose is feedback collection.
  _Avoid_: Survey route, survey page

- **Feedback** — The operational area where staff review form responses, form reports, and check-in recency. Feedback is for interpreting people-facing responses and follow-up signals, not for defining the forms themselves.
  _Avoid_: People, relationships, HR, survey dashboard

- **Topic** — A node in a subject's resource tree. Topics group student-facing resources for that subject and may contain child topics.
  _Avoid_: Learning module, UCAT module

- **Topic deletion** — An AdminStaff action that hides a Topic and every subtopic beneath it in one operation while retaining their identities, resources and history. The confirmation explains the subtree scope. Restoring a Topic does not automatically restore its subtopics; parents must be restored before children.
  _Avoid_: Permanent subtree deletion, parent-only deletion

- **Topic resource** — A student-facing study item attached to one topic, such as a file or topic flashcards. Topic resources belong to the general student resource experience, not the UCAT Learn catalog.
  _Avoid_: Learning module block, lesson content

- **Topic flashcards** — The ordered cloze flashcards attached directly to one topic. The topic itself is the collection boundary students open from Resources.
  _Avoid_: Deck, learning module, file, flashcard collection

- **Flashcard** — One cloze-deletion study prompt attached to a topic. Flashcards use cloze markers in the prompt itself and do not have separate front/back sides.
  _Avoid_: Basic card, note, question

- **Flashcard review card** — One reviewable cloze marker generated from a flashcard. A flashcard with multiple cloze markers creates one review card per marker, and each review card has its own spaced-repetition state.
  _Avoid_: Flashcard side, front/back card, note

- **Flashcard study preset** — An AdminStaff-managed, immutable-versioned set of scheduling rules assigned to a Subject and shared by that Subject's flashcard review cards. Students may override desired retention per preset; daily allowances remain Student-wide and are not part of a preset.
  _Avoid_: Deck options, tutor settings, topic settings

- **Flashcard study day** — The student's daily scheduling and limit window, running from 4:00am to 4:00am in the Student's saved timezone. Changing timezone affects future boundaries without rewriting earlier study days.
  _Avoid_: Calendar day, UTC day, session

- **Flashcard daily allowance** — One Student-wide pair of New and Review limits for a Flashcard study day, shared by every Subject and filtered study view. Learning and Relearning repetitions already in progress do not consume additional allowance.
  _Avoid_: Subject allowance, preset allowance, Topic limit

- **Flashcard scheduling state** — A review card's position in the spaced-repetition lifecycle: New before introduction, Learning during initial steps, Review after graduation, or Relearning during post-lapse steps.
  _Avoid_: Queue, rating, mastery

- **Flashcard sibling** — Another flashcard review card generated from the same Flashcard, such as a different cloze marker. Sibling relationships come from shared Flashcard identity, not Topic proximity.
  _Avoid_: Related card, adjacent card

- **Buried flashcard review card** — A review card temporarily withheld until the next Flashcard study day, either through sibling burying or an explicit Student action.
  _Avoid_: Suspended card, deleted card

- **Suspended flashcard review card** — A review card withheld indefinitely until a Student or AdminStaff explicitly resumes it.
  _Avoid_: Buried card, deleted card, inaccessible card

- **Leech review card** — A review card whose repeated Review-state lapses warrant a suggestion that the Student suspend or revisit it. Leech status never suspends a card automatically.
  _Avoid_: Automatically suspended card, difficult card

- **Flashcard review history** — The immutable sequence of committed answers and explicit scheduling operations for one Student and review card, including undone and reset events.
  _Avoid_: Current review state, mutable audit row

- **Due flashcard review** — A student study mode that shows only flashcard review cards whose spaced-repetition state is due. Student ratings update the review card's next due date and scheduling state.
  _Avoid_: Quizlet mode, browse mode

- **Free flashcard study** — A student study mode that shows all flashcard review cards in a selected topic without changing spaced-repetition state.
  _Avoid_: Due review, scheduled review

- **Anki flashcard import** — A staff workflow for bringing existing Anki cloze material into a topic from a text export such as CSV. The import accepts cloze cards only; front/back cards and `.apkg` package parsing are not part of the first flashcard import scope.
  _Avoid_: Mobile sync, push reminder setup, basic-card import

- **Flashcard import row** — One row in an Anki flashcard import. The row must provide cloze text and may provide a title, order, and extra answer-side context.
  _Avoid_: Anki note model, front/back row

## Medicine interview practice

- **Interview waiting-room call** — An optional, unrecorded group conversation for the students, tutors and AdminStaff in an online interview before the round starts, entered with camera and microphone off. Starting the round ends the shared conversation; pauses and waiting between rotations do not reopen it.

- **Interview station** — A reusable interview exercise comprising one shared reading prompt and one or more ordered, linked questions, with exactly one category and an overall score maximum. Interviews are assembled from whole stations.

- **Interview station question** — One question belonging to a particular station, with its own rubric, recommended answering time and any number of question tags. It is authored as part of that station rather than selected or reused independently.
  _Avoid_: Standalone bank question, independently reusable question

- **Interview station attempt** — One student's performance at one station in an interview round, with one overall score, optional general station feedback and optional scores and feedback for its individual questions.

- **Interview exam mode** — A coordinated mock interview mode in which the tutor can see and hear the student during reading time, while the student sees only their own video preview and the prompt. Communication becomes two-way during question time and stops in both directions during marking; when recording is enabled, it covers question time only.

- **Interview feedback mode** — A coordinated mock interview mode with two-way communication throughout reading, question and feedback time. When recording is enabled, it covers question time and verbal feedback, excluding reading time.

- **Interview rotation** — One allocation of students across the stations of a coordinated mock interview. Any participating tutor may explicitly advance the group once the required station work is finished; losing a connection does not itself stop the interview.

- **Scheduled interview round** — A coordinated mock interview arranged for a future date and time and shown in the selected students' upcoming interviews. Students may come from different interview classes while holding current interview enrolment. The scheduled time does not start the round automatically; a participating tutor explicitly starts it.

- **Interview station score** — One overall assessment of a student's performance at a station, allowing non-integer values up to that station's configured maximum, which defaults to six. A student's interview total is the sum of their station scores against the sum of the station maxima.

- **Interview question score** — An optional assessment of one question out of its station's maximum. The average of entered question scores suggests a station score; the tutor enters the overall station score separately. Blank scores are excluded from the suggestion, while zero is a score.

- **Interview attribution correction** — A completed mock's correction of who performed an encounter. Replacing a mistakenly listed Student transfers all their encounters to an eligible Student outside the mock; a station's tutor can instead swap two participating Students' complete encounters at that station. Scores, feedback, timing and recordings remain together. Affected released results are withdrawn until explicitly released again; historical releases and published performance-review evidence are retained.

- **Interview result release** — The explicit action that makes a mock interview's scores and feedback visible to its students. Viewing released results requires current interview enrolment, including when viewing a past attempt.

- **Interview tutor assignment** — A tutor's responsibility for one station throughout a round. Assignments are fixed once the round starts; another tutor cannot take over that station mid-round.

- **Partial interview result** — A result containing a station explicitly marked not assessed with a reason. That station is excluded from the total possible points; the result is labelled partial. A missing score alone is not an agreed exception or a zero.

- **Interview performance review** — A tutor’s written assessment and practice recommendations for one Medicine Interview student, recorded for a date and explicitly published to that student. An initial diagnostic and a follow-up review are the same kind of record. Each published version retains the released mock evidence available at publication. Only the author can edit the review, and a draft correction leaves the published version visible until republication.
  _Avoid_: Check-in, interview result, diagnostic note

- **Interview result correction** — A draft change to an already released score or written feedback. Students continue to see the previous release until the correction is explicitly released. Available recordings are released alongside scores and written feedback.

- **Interview reading prompt** — The shared scenario or instructions belonging to a station, shown during reading time and used for that station's printed prompt. It is authored separately from the station's questions, so reordering them does not change the prompt.

- **In-person interview student claim** — A tutor's selection of the student physically arriving at their station during waiting or reading time, independently of that tutor's readiness. In-person interviews have no system-assigned station order, and a student cannot be claimed by two tutors simultaneously; correcting a student after feedback or a score exists requires confirmation that those entries belong to the newly selected student. Claims lock when question time starts and stay locked throughout the encounter.

- **Idle interview station** — An unoccupied station whose tutor explicitly acknowledges readiness for the rotation. Every tutor must acknowledge readiness before reading starts; students may arrive and be selected during reading. A station with no student when question time begins remains idle and does not complete any student's station attempt.

- **Interview scheduling allowance** — Configurable time reserved for feedback and changeover in each rotation's planned duration. It contributes to calendar estimates and consecutive round start times; live feedback still ends when tutors explicitly finish.

- **Interview round participation** — The live portal's liveness, authoritative-state recovery and server-deadline wakeup lifecycle. A heartbeat indicates recent server contact, independently of deliberate readiness or media connectivity. Viewing results does not constitute live participation.

- **Interview question answering interval** — The time during question time for which a tutor has selected a station question. Question 1 is selected initially; each later selection or revisit starts another interval. Pauses are excluded. These intervals label recording playback and are independent of assessment completion.

- **Interview station recording** — One continuous recording of one Student’s station encounter, covering question time and, in Feedback mode, verbal feedback. Muted microphones, disabled cameras and pauses leave silent or blank gaps. Reading and Exam-mode marking are excluded.

- **Answered interview question** — A question for which the tutor has entered feedback. Question navigation alone does not make a question answered.

- **Interview tutor access** — Access to interview content and teaching for tutors with the Medicine interview subject, following the subject-based access pattern used for UCAT. Any tutor participating in a round may release its results once all student results are ready.

- **Interview station category** — The single configurable classification assigned to a bank station. Categories may be grouped, such as Personal → Motivation; they are separate from tags.

- **Interview question tag** — A configurable label assigned to an individual station question. A question may have multiple tags, independently of the category of its owning station.

- **Interview station placement** — One ordered use of a whole bank station in an interview, including that station's prompt and complete sequence of questions. The same station may appear more than once in an interview, with a repetition warning.

- **Live interview rubric correction** — A saved change to the marking guidance for a station question during delivery. Tutor views show the latest saved guidance immediately, including completed mocks, without revision notices. The station's question wording and order remain fixed for that round; released Student snapshots retain their guidance.

## UCAT content

- **UCAT question difficulty** — The proportion of the target UCAT candidate cohort expected to answer a question incorrectly on first exposure under realistic section timing and without assistance. It ranges from 0 to 1, with higher values meaning harder; `null` means unknown. Before representative response data exists it is an authored estimate, and once sufficient data exists it may be updated from observed first-exposure performance without changing its meaning.
  _Avoid_: Proportion correct, ability level, time burden, calibrated difficulty when based only on an authored estimate

- **UCAT question facility** — The observed proportion of eligible candidates who answer a question correctly on first exposure under realistic section timing and without assistance. Higher values mean easier; it is the complement of UCAT question difficulty for the same cohort and evidence window.
  _Avoid_: Question difficulty, general accuracy, repeat-attempt accuracy

- **UCAT question time burden** — The expected active working time, in whole seconds, for a candidate from the target UCAT cohort to submit a fully correct answer on first exposure, under realistic section timing and without assistance. A question is encountered in its authored position within its stem, so its burden includes the initial reading or subsequent re-reading normally attributable to that position. `null` means unknown. Before representative response data exists it is an authored estimate; once sufficient data exists it may be updated to the denormalised average of eligible observed successful-answer times without changing its meaning.
  _Avoid_: Time limit, exam pace allowance, one student's time spent, repeat-attempt average

- **Observed successful-answer time** — The active working time recorded for one eligible candidate's fully correct first-exposure answer to a question under realistic section timing and without assistance. It is evidence used to calibrate UCAT question time burden, not itself the question's time burden.
  _Avoid_: Time burden, all-attempt average, time limit

- **UCAT exam pace allowance** — The section time limit divided across its questions. It is a uniform pacing budget, not an estimate of how long a particular question takes to answer correctly.
  _Avoid_: Question time burden, observed answer time

- **UCAT AI review** — A durable quality-review pass over saved UCAT question content that applies verified AI repairs and identifies changes requiring staff judgment. It runs in the background for stems entering review and is never part of the bulk-import critical path.
  _Avoid_: AI approval, mandatory review, explanation generation

- **AI review freshness** — Whether a UCAT AI review result still represents the exact content and review contract it assessed. Re-running review reuses fresh results and reviews only changed question scopes; changing shared stem content makes every dependent question stale.
  _Avoid_: Reviewed once, import status, saved state

- **Approval-required change** — A complete AI-proposed correction whose meaning or destructive effect requires staff judgment before it is applied. Staff approve the proposed change in one action rather than manually recreating the edit.
  _Avoid_: Manual edit, automatic fix, review note

- **Manual-review flag** — An unresolved UCAT content concern that requires staff judgment because the reviewer cannot safely apply an automatic fix. A flag should carry a directly applicable proposed change when one can be produced, remains attached to imported content until resolved, and prevents publication while it is current and unresolved.
  _Avoid_: AI failure, import blocker, warning

- **UCAT readiness gate** — A code-defined UCAT structure or completeness rule that determines whether a question stem may enter review. A failed gate never prevents structurally storable content from being saved as a draft.
  _Avoid_: AI finding, quality score, mandatory AI review

- **Verified AI repair** — A bounded change to saved UCAT question content whose resulting candidate passes the relevant readiness gates and repair-specific verification. Verified repairs are applied durably with recoverable before-and-after content; changes that cannot be verified remain suggestions for staff judgment.
  _Avoid_: Deterministic repair, silent rewrite, confidence-only edit

- **Bulk-import decision** — The stem-level choice to import a candidate as in review, import it as a draft, or omit it. In-review is available only when the stem passes UCAT readiness gates; draft accepts any structurally storable candidate. A Duplicate candidate defaults the affected stem to omit, but the tutor may deliberately override that advisory default after previewing the comparison.
  _Avoid_: Question import toggle, AI approval, publication decision

- **Bulk-import exclusion** — A reversible decision to omit one candidate stem or question from the current bulk import. Exclusion changes only the import batch and never deletes matching content already stored by Altitutor.
  _Avoid_: Delete question, deselect, dismiss warning

- **Duplicate candidate** — A non-deleted existing or same-batch UCAT stem or question that exactly matches or is highly similar to bulk-import content. Exact matches and possible near-copies remain distinct advisory reconciliation findings; they never block import or publication, and draft, in-review, and published content are all eligible for comparison.
  _Avoid_: Proven duplicate, reconciliation pair, deleted-content match

- **Shared-stem match** — A bulk-import stem whose passage or shared context matches existing or same-batch content while its question bundle differs. It is an advisory reconciliation finding with keep-or-exclude actions, never an import or publication blocker, and is never automatically merged into existing content.
  _Avoid_: Complete duplicate, automatic merge, duplicate question

- **UCAT question tag assignment** — The question-level classification selected from the valid taxonomy for its UCAT section. Bulk import preserves existing staff-selected tags, otherwise uses deterministic inference when available, and asks AI to assign tags only when deterministic inference returns none.
  _Avoid_: Stem category, review category, AI retagging

- **UCAT stem category** — The stem-level classification within one UCAT section. Bulk import may assign or correct it automatically when section structure determines the category; ambiguous category changes require staff approval.
  _Avoid_: Question category, question tag, review category

- **UCAT review dimension** — One of five independent aspects of UCAT content quality assessed during AI review: presentation integrity, UCAT suitability, difficulty and timing, answer correctness and fairness, or explanation quality. Stem classification and question tagging are corrective pipeline actions rather than review dimensions.
  _Avoid_: Review category, stem category, question tag

- **UCAT content rating** — A student's thumbs-up or thumbs-down evaluation of one displayed UCAT insight or answer explanation, optionally accompanied by a reason. The rating stores the displayed content and its context so later wording revisions remain distinguishable. _Avoid_: feedback, survey response, content vote

- **UCAT insight rule** — A stable evidence-to-guidance decision representing one coaching intent; its identity persists across dynamic values and wording revisions so the same intent can be previewed, verified, and rated together. _Avoid_: insight title, preview case, wording version

- **UCAT mock exam** — A complete practice exam made of UCAT section content that students can attempt as an exam-like experience. It is created against an explicitly selected UCAT exam blueprint. A published, non-deleted mock occupies one global contiguous mock-catalog position independent of blueprint version or test year; draft and in-review mocks stay visible to tutors but are unnumbered and do not reserve a position. Current catalog positions may change when published mocks are reordered or removed, while attempt history keeps its captured name. Soft deletion preserves its attached component sets for faithful restoration. A published, non-deleted mock occupies those sets in the catalog; otherwise they keep mock ownership but use standalone catalog identity until explicitly detached.

- **UCAT exam attempt start** — The moment a student confirms **Ready to Begin** and enters the first timed or untimed exam segment (instructions or questions). This is when a set attempt, mock attempt, or practice session is considered started for quota, progress, and resume — not when they open the launch screen and not when they submit their first answer. Instructions time (when configured) is part of the attempt from this point.
  _Avoid_: Launch click, first answer, session created

- **Incomplete UCAT exam attempt** — A started set attempt, mock attempt, or practice session that is still eligible to resume. It remains incomplete until the student submits, a timed attempt is finalized by its server deadline, the student discards it, or an untimed attempt expires seven days after its last activity.
  _Avoid_: Unsubmitted answers, draft session

- **Expired UCAT exam attempt** — An untimed incomplete set attempt, mock attempt, or practice session whose last activity was more than seven days ago. Expiry frees the student's in-progress slot and preserves the attempt for audit, but does not score it or place it in completed history.
  _Avoid_: Timed expiry, automatic submission, completed attempt

- **Discarded UCAT exam attempt** — An incomplete set attempt, mock attempt, or practice session that the student explicitly ends without submitting for a score. Discard preserves the attempt and answers for audit, frees the in-progress slot, and never places the attempt in completed history.
  _Avoid_: Delete attempt, submit partial attempt, scored attempt

- **UCAT exam timing segment** — One timed or untimed portion of an exam attempt with its own rules and optional server countdown. Examples: set instructions, set questions, one mock set’s instructions, one mock set’s questions, one practice question unit (single question or whole stem). Timed segments store a server `ends_at` while active; untimed segments have no countdown. The server clock applies to the **current segment only**, not the whole mock or practice session in one lump.
  _Avoid_: Whole-exam timer, session timeout

- **UCAT question active time** — The time attributed to a question while it is current and the UCAT question engine is visible. It pauses when the page is hidden, disconnected, or leaves the question segment, then resumes from the accumulated value when the student returns; a timed exam segment's server countdown continues independently while the student is away.
  _Avoid_: Wall-clock session time, background time, dwell time

- **Practice session active time** — The accumulated UCAT question active time across an incomplete or completed Practice session. It excludes time while the engine is hidden, disconnected, or exited, including gaps between resumed visits.
  _Avoid_: Time since session creation, wall-clock practice duration

- **In-progress UCAT exam attempt limit** — A student may have at most one incomplete set attempt, mock attempt, or practice session at a time (across all three). Starting a different set, mock, or practice while one is incomplete opens a blocking dialog: **resume** the current attempt, or **discard** it unscored and then start the new one. Same one-at-a-time rule as skill trainer attempts, but scoped to exam-style activities (sets, mocks, practice) as a group.
  _Avoid_: Multiple drafts, parallel mocks

- **UCAT exam attempt finalization** — Closing out an incomplete attempt as a scored result by setting `completed_at` and scoring all questions with current answers (unanswered = 0). Applies to explicit submit and timed-attempt deadline expiry; expiration and discard are unscored terminal outcomes and do not appear in completed history.
  _Avoid_: Abandon without record, discard draft

- **UCAT exam segment catch-up** — When a student returns after being away, the server replays any timing segments whose `ends_at` has already passed: each expired segment is finalized the same way as in-session time expiry (unanswered in that segment score 0; mocks advance to the next segment). Catch-up runs until the current segment still has time remaining or the whole attempt is complete. The student then resumes at that computed position.
  _Avoid_: Pause timer, single-segment-only expiry

- **UCAT exam attempt resume snapshot** — Server-persisted JSON of question-engine state for an incomplete attempt: phase, segment position, question index, visited and flagged questions, selected answers, syllogism snapshots, practice-specific position, and current segment `ends_at` when timed. Updated as the student works so reload, new device, or explicit resume restores the same screen. Answer rows in `student_question_attempts` are kept in sync for scoring; the snapshot is the source of truth for UI position.
  _Avoid_: Session storage only, client-only state

- **Practice session** — One student run of practice mode (fixed stem batch or unlimited stems) tied to a `student_practice_sessions` row. Fixed Practice completes only after the student works through every question; unlimited Practice completes when the student chooses **Finish practice**. Either may instead be discarded or expire after seven days without activity. Submitting an individual stem, including when a timed stem expires, records answers and may show feedback for that stem but does not itself complete the session; the student may continue or resume the same session across visits while it remains incomplete.

- **Practice review timing** — The student's choice to see feedback after each question stem or only after the practice session is submitted. Review-at-end practice does not use the question engine's pre-submission review screen; finishing submits the entered stems and opens the completed practice-attempt page.
  _Avoid_: Practice mode, set mode
  _Avoid_: Per-stem session, practice attempt per question

- **UCAT Free quota reset entitlement** — A student-held entitlement that a student may explicitly use before its expiry date to make all UCAT Free quota areas count usage from the reset moment rather than from the normal quota-period start. The expiry date lasts until the end of that calendar day in the student's timezone. A student may hold multiple reset entitlements; when they use one, the entitlement expiring soonest is consumed first. It is visible with the student's Free quota status even before they hit a quota wall, is never used silently, and does not delete exam, practice, learn, or trainer history.
  _Avoid_: Admin reset, quota deletion, free quota override

- **Admin UCAT quota reset** — A staff-only corrective action that immediately resets a selected student's current UCAT Free quota usage for one quota area. It is an operational adjustment tool, not a student-held entitlement and not a Pro access grant.
  _Avoid_: Quota reset entitlement, Force Pro, manual online access

- **In-progress exam attempt resume (UX)** — While a student has an incomplete set, mock, or practice session, show a **persistent site-wide banner** whose primary action opens the unified active-attempt experience and whose secondary action discards it after confirmation. No separate “In progress” section on progress pages — history lists **completed** attempts only. **Auto-resume:** opening the same set or mock they already started goes straight into that attempt instead of starting over. Opening a _different_ set, mock, or practice shows one resume-or-discard dialog that includes the discard warning without opening a second confirmation. Practice has no stable content id like a set; it resumes through the same active-attempt experience rather than by starting a new filtered batch.
  _Avoid_: In progress tab, session storage resume

- **UCAT exam attempt lifecycle (scope)** — The hardened attempt model (start at Ready to Begin, server segment clock, resume snapshot, one in-progress slot, site banner, finalization rules) applies to **sets**, **mocks**, and **practice** only. Session-linked sets and mocks follow the same rules. **Learn** lesson question blocks and **skill trainer** are out of scope for this shared in-progress slot; skill trainer keeps its own attempt rules.
  _Avoid_: Lesson practice as full exam, global attempt for drills

- **Session-assigned stem activity** — A question stem attached to a class session and worked inline from that session's resources. It is complete for a student once every question in the stem has been submitted; it is quota-exempt and creates neither a UCAT exam attempt nor Practice history.
  _Avoid_: Practice session, standalone stem attempt, lesson question block

- **Mock set attempt** — For each set within a UCAT mock, a `student_question_set_attempts` row is created when the mock **enters that set’s first timing segment** (instructions if configured, otherwise questions). Not at mock launch screen, not on first answer. Linked to the parent mock attempt. Holds per-set question attempts for scoring when that set’s segments end or the mock is finalized.
  _Avoid_: Lazy set attempt on first answer, all sets upfront at intro

- **In-progress question attempt sync** — During an incomplete set, mock, or practice session, each answer selection and flag toggle is upserted to `student_question_attempts` promptly (debounced), with `is_submitted: false` until attempt finalization. The resume snapshot and question rows are kept aligned so partial work survives reload and device changes.
  _Avoid_: Answers only on submit, snapshot-only persistence

- **UCAT section** — One of the canonical UCAT areas, such as Verbal Reasoning, Decision Making, Quantitative Reasoning, or Situational Judgement.

- **Learning module** — A node in the UCAT Learn catalog tree. Two mutually exclusive kinds: **folder** (organizes child modules) or **lesson** (delivers ordered content blocks). A module is exactly one kind — never both. May optionally belong to one UCAT section for grouping on `/learn`. Tutors manage the catalog in tutor-web; students browse the tree on `/learn` and open lessons at `/learn/{id}`.
  _Avoid_: Course, topic, unit

- **Learning module folder** — A learning module that contains only child learning modules in display order. Has no content blocks. Completion progress is derived from its descendants. Browsing or expanding folders does not consume UCAT Free learn quota.
  _Avoid_: Category, module group, container node

- **Learning module lesson** — A learning module that contains only ordered content blocks. Has no child modules. The student lesson view (`/learn/{id}`) applies to lessons only. First open of a never-before-viewed lesson in the current quota period consumes one UCAT Free learn quota unit; returning to any previously viewed lesson does not consume future learn quota. Tutors configure **lesson display mode** per lesson: **scroll** (all blocks on one page with TOC anchor jumps) or **stepped** (one block at a time with previous/next navigation). Gating (`require_completion_before_next`) applies in both modes — in scroll mode, TOC jumps to a block are blocked until prior gated blocks are complete.
  _Avoid_: Learning unit, module page, lesson node

- **Learning module lesson display mode** — Tutor-authored setting on each lesson. **Scroll:** all blocks visible on one scrollable page; table of contents jumps to in-page anchors. **Stepped:** one block visible at a time; footer previous/next moves between blocks. Default for new lessons: stepped.
  _Avoid_: View mode, layout toggle

- **Learning module block** — One ordered content unit within a learning module lesson. Stored in a dedicated blocks table (not inline JSONB on the lesson). Types: rich text, video, file, question stem, single question, or skill trainer. Images are embedded in rich text blocks only — there is no separate image block type. Video blocks store an external embed URL (YouTube, Vimeo, Loom, etc.) in block `content` — no uploaded video storage in v1. Each block has display order, an optional `require_completion_before_next` gate (default on), and typed foreign keys where the content references existing UCAT entities (stems, questions, files, skill trainer types). Simple payloads (e.g. rich text body, video URL) may live in a small JSONB `content` column on the block row. Tutors may attach either a whole question stem or a single question per block — both block types are supported.
  _Avoid_: Lesson section, content chunk, block JSON

  _Avoid_: Trainer playlist, drill set

- **Learning module video block** — Embeds an external video URL (YouTube, Vimeo, Loom, etc.) stored in block `content`. Block completion when at least 50% has been watched.
  _Avoid_: Uploaded video, media block

- **Learning module skill trainer block** — A learning module block that references one skill trainer type. The student runs a timed embedded skill trainer session using a random queue from approved active items in that trainer's bank. Block completion when that learn-context session completes (time expiry or current run finished). Does not consume UCAT Free skill-trainer quota — only the parent lesson's learn quota applies.
  _Avoid_: Embedded trainer game, inline drill

- **Learning module question block** — A learning module block that embeds UCAT assessment content for students. **Stem block:** references a question stem; the student works through all questions on that stem. **Question block:** references one question on a stem; stem context is shown when the question belongs to a stem. Student-facing lessons may only resolve published assessment content (an accessible lesson may grant access to referenced private published content without placing it in the public question pool). Answers submitted from learn blocks do not consume UCAT Free practice quota.
  _Avoid_: Practice embed, inline quiz

- **Pending generated assessment placeholder** — A tutor-only learning-module stem or question block that reserves a slot for an AI-generated question stem still in the normal generation and approval workflow. Allowed only on unpublished lessons (draft or in review); never student-visible. May be saved before stem/question IDs exist, keyed by the generation run; the lesson editor polls that run, links IDs when ready, and keeps the block pending until the stem is published. A question-block placeholder still comes from a generated stem and binds to one question on that stem (typically the first). Once the stem is published, it becomes an ordinary learning module question block referencing that content. Publishing a lesson that still has pending placeholders is blocked. A stem embedded only in unpublished lessons may still move between draft and in review; only **published** lesson embeddings (or session links) block withdrawing that stem from student-safe status.
  _Avoid_: Lesson-only question, embedded draft stem, unpublished student content, orphan generated question, private-lesson-only placeholder

- **Learning module block completion** — Per-block progress tracked for the student. **Text:** scrolled to the bottom. **Video:** at least 50% watched. **File:** embedded viewer (iframe / PDF) entered the viewport, or the download/open link was clicked. **Question stem:** every question on the stem has a submitted answer. **Question:** that question has a submitted answer. A student may manually mark an individual block complete (override). Lesson completion is derived only from block completion — there is no separate lesson flag independent of blocks.
  _Avoid_: Section done, step finished

- **Learning module lesson completion** — A lesson is complete when every block in that lesson is complete (including manually marked blocks). The lesson-level **Mark as complete** control marks all blocks in that lesson complete at once; it does not maintain a separate completion state.
  _Avoid_: Course finished, module done flag

- **Learning module folder progress** — Completion percentage for a folder is rolled up from its descendant lessons and folders (child module completion feeds parent display progress on `/learn`).
  _Avoid_: Category progress, folder checkmark

- **Learning module progress** — Per-student progress on the Learn catalog. **Module progress row:** one per `(student, learning module)` — records `started_at` (first lesson open; consumes learn quota when applicable), cached completion percentage, and timestamps. **Block progress row:** one per `(student, learning module block)` — records block completion, manual override, and type-specific interaction state (e.g. video watch percentage). Lesson completion is derived from block rows; folder completion rolls up from descendant module rows. Block rows are created lazily as the student interacts.
  _Avoid_: Lesson attempt, course enrollment

- **Session-linked learning module** — A **published** learning module lesson attached to a class session via `ucat_sessions_resources` (alongside sets, mocks, and question stems). Only **lessons** may be session-linked — folders are catalog structure only. Unpublished lessons cannot be attached. Students on that session's class roster may open the linked lesson from the session view; access follows the same session-scoping pattern as session-linked question stems. Session links also block withdrawing or soft-deleting the lesson until removed.
  _Avoid_: Session course, assigned module folder

- **Learning module lesson visibility** — A lesson uses the shared **UCAT content status** and **UCAT content access scope**. Only **published** lessons can be student-accessible. A **published public** lesson appears on `/learn` for students with Learn access. A **published private** lesson is excluded from the global catalog but remains openable when session-linked for rostered students. Draft and in-review lessons are tutor-only and are not student-accessible even if session-linked. Folders have no independent student visibility rule beyond containing accessible descendant lessons; `deleted_at` retires a module entirely.
  _Avoid_: is_private, published flag, is_active, catalog toggle, folder lifecycle

- **Skill trainer** — A gamified, timed UCAT drill that targets one narrow skill (e.g. speed reading, mental maths). Separate from exam questions, sets, mocks, and practice — own catalog, content bank, scoring rules, and attempt history. A student picks a trainer type, plays for a configured time limit, and earns a score. Optional passage text may be imported from an existing question stem when authoring VR items; skill trainer play does not count as practice or exam attempts.
  _Avoid_: Mini practice, drill mode, skill game

- **Skill trainer type** — One of six fixed catalog entries (Find the word, Find the concept, Quick syllogisms, Mental maths, Numpad speed, Calculator maths speed). Each belongs to one UCAT section and has admin-configurable timing and scoring. The catalog is seeded in the database; admin may enable or disable a type but cannot add new types without a code release.
  _Avoid_: Skill trainer game, exercise mode

- **Skill trainer item** — One unit of drill content within a skill trainer type (e.g. one VR passage with keywords and hit targets, one maths question, one calculator button sequence). Authored for the skill trainer bank only; not an exam question stem.
  _Avoid_: Trainer question, drill stem

- **Skill trainer config** — Admin-editable timing and scoring rules for one skill trainer type (time limit, base points, wrong-answer penalty, streak rules, speed bonus window/max points). Snapshotted when an attempt starts. Interaction tolerances (e.g. hitbox padding around a target sentence) and formulaic scoring for item complexity (mental maths difficulty, numpad sequence length) are computed in application code, not admin settings.
  _Avoid_: Trainer settings, game config

- **Skill trainer target** — A correct interaction location within a skill trainer item (e.g. the sentence containing a keyword, or one occurrence of a concept in a passage). Stored as authored metadata on the item; click/drag tolerance padding is a fixed UI constant, not configurable per trainer. Find the word: target sentence index within the passage. Find the concept: character offsets (plain text) per occurrence.
  _Avoid_: Hitbox config, hotspot setting

- **Skill trainer item bank** — The set of active skill trainer items for one trainer type. Items are stored in a single bank per type with a JSONB content payload validated per trainer key; VR items may optionally reference a source question stem for imported passage text only.
  _Avoid_: Trainer question pool, drill database

- **Skill trainer item authoring** — Tutors create and edit skill trainer items in tutor-web (list + detail routes, similar to the UCAT questions workflow). Admin-web configures trainer-level timing and scoring only, not individual item content.
  _Avoid_: Trainer content admin, drill CMS

- **Skill trainer item approval** — Skill trainer items follow the same approval workflow as question stems: `approved`, `pending`, or `rejected`. New tutor-authored items default to pending. Only approved and active items are included in the student item bank. Admin staff may approve, reject, or deactivate items; tutors author and edit.
  _Avoid_: Trainer publish, content review queue

- **Skill trainer attempt** — One student play-through of a single skill trainer type from start to finish (or time expiry). Consumes one UCAT Free skill-trainer quota unit when started. Produces one score used for personal history and leaderboards. The timer is fixed at start (`ends_at = started_at + time limit`) and keeps running if the student leaves and returns — resuming the same in-progress attempt does not consume another quota unit. A student may have at most one in-progress skill trainer attempt at a time, across all trainer types.
  _Avoid_: Trainer session, drill run

- **Skill trainer attempt resume** — Returning to an in-progress skill trainer attempt continues the same timed run with the remaining time on the server clock. Abandoned attempts are not auto-completed; they remain in progress until time expires or the student finishes. Starting a different trainer type while one is in progress is blocked until the current attempt ends or expires.
  _Avoid_: Attempt restart, new run

- **Skill trainer attempt expiry** — When the server clock reaches `ends_at`, the attempt is finalized lazily on the next skill-trainer API call: `completed_at` is set to `ends_at`, in-progress item state is cleared, and the score becomes eligible for leaderboards. No background cron is required.
  _Avoid_: Timer job, session timeout worker

- **Skill trainer attempt item** — One skill trainer item completed within an attempt (e.g. one passage finished, one maths question answered). Records score delta and a result summary; used for analytics and score audit. In-progress partial state for the current item lives on the parent attempt, not as an attempt item row until complete.
  _Avoid_: Round, trainer question attempt

- **Skill trainer item queue** — The ordered list of items presented during one attempt. Built at attempt start by shuffling the active item bank; when exhausted, reshuffled and continued until time expires. The same item is not shown twice in a row when the bank has more than one item. Queue state is persisted on the attempt for resume.
  _Avoid_: Item playlist, drill order

- **Skill trainer leaderboard** — A ranked list of students by best attempt score for one skill trainer type within a time window. One board per trainer type (not global across types). Windows: this week (ISO week, student timezone) and all time. Only completed attempts count. Ties broken by earlier achievement.
  _Avoid_: High scores table, global ranking

- **Question stem** — The shared prompt, passage, scenario, table, image, or setup that one or more UCAT questions refer to.

- **Question catalog search** — Tutor-facing, case-insensitive literal substring matching across one or more tutor-selected question-content scopes: question stem text, question text, answer-option text, and tutor source note. It is not relevance-ranked, semantic, or whole-word-only search.
  _Avoid_: Relevance search, semantic search, full-text search

- **Question catalog projection** — An internal, synchronously maintained, one-row-per-stem read model containing the searchable text and summary metadata required to query the tutor question catalog efficiently. Its first consumer is the tutor question catalog; other workflows may reuse the read model only when they need the same stem-level query shape, without sharing the catalog endpoint or tutor-specific interface.
  _Avoid_: Question cache, student question view, shared question endpoint

- **Question progress point** — One unit toward a student's "questions completed / total questions" progress ratio. Each non-syllogism question contributes one point. A syllogism stem contributes two points total, regardless of how many conclusion statements it contains. Soft-deleted questions are excluded from both completed and total counts.
  _Avoid_: Stem point, question attempt count

- **Accessible question bank** — The set of non-deleted questions on published question stems that the student may access, either publicly or through an explicit learning-module or session link. It defines the denominator for the student's UCAT progress totals.
  _Avoid_: All published questions, tutor question list, stem catalog

- **UCAT content status** — The authoring lifecycle shared by question stems, question sets, mock exams, and learning module **lessons**: **draft**, **in review**, or **published**. Draft and in-review content is tutor-only. Published content may be student-accessible according to its access scope. AI generation creates question stems in review; tutor authoring creates drafts. Published content may be edited in place, and may be moved back to in review or draft to withdraw it from student access. Sending a mock for review submits its remaining draft component sets first, and publishing a mock publishes its unpublished component sets first; either cascade is all-or-nothing. Learning module **folders** do not use this lifecycle — they are catalog structure only.
  _Avoid_: Approval status, visibility, active status, folder lifecycle

- **UCAT content access scope** — The access rule for published question stems, question sets, mock exams, and learning module **lessons**: **public** content may appear in the relevant student pool or Learn catalog, while **private** content is accessible only through an explicit learning-module or session link. Access scope has no student-facing effect until the content is published. A public parent cannot contain a private child. Learning module **folders** do not use access scope for student visibility; a folder appears when it has at least one accessible descendant lesson.
  _Avoid_: Publication status, approval, visibility

- **UCAT authoring MCP** — The single remote, Supabase OAuth-authenticated Codex interface for reading and changing UCAT authoring content. It may create or edit draft and in-review content and apply recoverable changes to published content, but cannot publish, unpublish, hard-delete, or delete published content; every mutation is attributed to the acting UCAT tutor.
  _Avoid_: Production maintenance MCP, tutor-web replacement, service-role authoring API, autonomous publisher

- **UCAT authoring revision** — An opaque concurrency token returned with every MCP aggregate read and required by MCP updates or review submissions. The database checks it while holding the aggregate lock and rejects stale writes, requiring Codex to re-read and reconcile.
  _Avoid_: Content version, publication revision, updated-at timestamp

- **Deleted UCAT content** — A soft-deleted question stem, question set, mock exam, or learning module **lesson**. Deleted content is hidden from students and normal tutor lists and appears in the tutor Deleted view. Restoring deleted content always returns it to draft. A deleted question set may be restored only when every remaining member stem belongs to the set's UCAT section. Learning module folders may also be soft-deleted as catalog structure, but they do not participate in the content status lifecycle.
  _Avoid_: Archived content, unpublished content

- **UCAT publication readiness** — The hard validation required before a question stem, set, mock, or learning module **lesson** can become published. A stem requires a category, valid answer structure, and complete student-facing explanations. Question tags improve discovery and remain a reconciliation concern, but do not block publication. A published parent may contain only published children, and a public parent may contain only public children. A lesson may publish only when every assessment block references published (non-deleted) stem/question content and has no pending generated placeholders; those stems may still be private so the lesson can grant access without putting them in the public pool.
  _Avoid_: Generation gate, review status, quality score

- **UCAT attempt content snapshot** — The semantically immutable copy of the stem, question, answer options, correct-answer metadata, and explanations stored when a question attempt is created. Completed and in-progress attempt review renders from this snapshot so later catalogue edits, withdrawal, or deletion cannot change what the student saw; a verified representation-only migration may change field names or encoding without changing that captured meaning.
  _Avoid_: Content version, live question lookup, resume snapshot

- **Question source channel** — The system-recorded workflow that first created a question stem, such as individual authoring, bulk import, or AI generation. This is provenance for tutor operations, not student-facing content.
  _Avoid_: Question type, answer mode, category

- **Tutor source note** — Optional free-text provenance entered by a tutor to describe where source-derived UCAT content came from. It complements the question source channel and is not shown to students.
  _Avoid_: Citation, student explanation, generation metadata

- **UCAT question set** — A practice unit that belongs to exactly one UCAT section and contains an ordered collection of question stems from that section. Belonging is a fact about the set, not a summary of its current members, so an unpublished set may be empty and still belong to its section. That section may be changed only while the set has no member stems. A set includes every question on each selected stem; question counts are derived from the selected stems, so tutor auto-selection may approximate a requested question total rather than match it exactly. Students cannot generate or persist their own sets. The set's UCAT section supplies the instructions shown before its questions.
  _Avoid_: Individual question playlist, multi-section set, mixed-section set, first-stem section

- **UCAT question set format** — The authored size intent of a UCAT question set: **full section** targets the official question total for its section, while **partial section** deliberately targets fewer questions. Actual question count remains derived from the set's member stems.
  _Avoid_: Mini set, inferred full set, question-count bucket

- **UCAT question set default pace** — The authored fallback working speed for a timed UCAT question set when no delivery prescription applies. `1×` is exam pace, below `1×` is slower and therefore allows more time, and above `1×` is faster and therefore allows less time.
  _Avoid_: Attempt pace, time multiplier, percentage of exam time, derived student speed

- **UCAT question set timing intent** — The authored default timing rule for a standalone UCAT question set: exam-relative pace, fixed answering duration, or untimed. It governs direct set attempts when no delivery prescription applies; mock component sets always use their mock blueprint's exact section timing.
  _Avoid_: Effective attempt timing, mutable attempt duration, unexplained seconds

- **Prescribed set pace** — The working speed assigned to one student's delivery of a question set, normally by a Study plan task. It selects the attempt's answering time without changing the reusable set or reserving different questions for each pace rung.
  _Avoid_: Set pace override, authored set pace, observed pace

- **Effective set attempt timing** — The immutable timing condition captured when a standalone set attempt begins, including its resolved answering duration, exam-speed equivalent, prescribed pace, and whether it came from the set default or a delivery prescription. Resuming or replanning never recalculates it, and mock timing cannot be overridden by a set prescription.
  _Avoid_: Current set timing, live task timing, recalculated deadline

- **UCAT question set blueprint reference** — The immutable UCAT exam blueprint version used as a standalone set's timing and composition provenance, not as part of its catalog identity. Every set has one reference. Attaching a set whose existing reference differs from the mock's blueprint is allowed only after it passes the target blueprint's slot-compliance rules, then explicitly rebases the reference to the mock blueprint; detaching retains that reference.
  _Avoid_: Catalog year, implicit current blueprint, nullable blueprint provenance

- **UCAT question set placement** — A UCAT question set is either standalone or belongs to exactly one UCAT mock. Placement is ownership for composition and restore; it is not by itself the student-facing catalog identity. Detaching a mock set makes it standalone; simultaneous membership in multiple mocks is not supported.
  _Avoid_: Shared mock set, many-mock membership, permanent mock ownership, catalog name as ownership

- **Standalone UCAT question set position** — The mutable contiguous position of a published set that is in the sets pool, within its UCAT section and format. Full-section and partial-section sets have independent sequences; draft and in-review sets remain unnumbered, and entering the sets pool as a published set appends it to the applicable sequence.
  _Avoid_: Permanent set number, cross-format sequence, hidden mock-set position, ownership as numbering

- **Mock component set** — A UCAT question set currently attached to one mock for one blueprint section. It uses full-section intent, the mock's exact blueprint timing, and the same blueprint reference as its mock while attached. Its catalog name is mock-relative only while that mock is published and not deleted; otherwise a published component uses standalone catalog identity without being detached. Sending the parent mock for review submits remaining draft components first; publishing the mock publishes unpublished components first.
  _Avoid_: Shared mock set, partial mock section, reusable simultaneous membership, mock name for a deleted parent

- **Mock section slot** — One blueprint section position in a UCAT mock. Draft mocks may have an empty slot after explicit detachment, but publication requires exactly one Mock component set in every slot whose official question total and answering time match the selected blueprint; category ranges and questions-per-stem are warnings rather than publication blockers. Section order is fixed by the blueprint.
  _Avoid_: Tutor-defined section order, permanent empty section, arbitrary extra set

- **UCAT authoring note** — Optional tutor-only text attached to a UCAT question set or mock for internal identification or editorial context. It never supplies student-facing identity.
  _Avoid_: Name, title, display name, student description

- **UCAT catalog name** — The deterministic student- and tutor-facing identity of a UCAT question set or mock, derived from its structured catalog position and occupying context rather than authored text. A published mock is `Mock N` in one global sequence; unpublished mocks are unnumbered. A set uses a mock-relative name only while a published, non-deleted mock occupies it; otherwise a published set uses its standalone position. The default expanded presentation uses the full section name, while space-constrained surfaces may use the canonical section abbreviation without changing identity. Attempt history preserves the expanded catalog name captured when the attempt begins.
  _Avoid_: Free name, authoring note, mutable attempt title, mock name for a non-occupying parent

- **Stem available in the question pool** — A published public question stem that is not included in any published, non-deleted question set. Draft and in-review sets do not reserve their stems from the pool.
  _Avoid_: Unused question, not attempted, not in any set

- **Set available in the sets pool** — A published public UCAT question set that is not occupied by a published, non-deleted mock. Draft, in-review, and deleted mocks do not reserve their sets from the pool. Sets-pool membership is also the set's standalone catalog identity.
  _Avoid_: Unused set, not attempted, not in any mock, mock ownership as library membership

- **Question stem review queue** — The tutor workflow for reviewing all in-review question stems, applying or reversing edits, and either publishing or returning each stem to draft. AI-generated, eligible bulk-imported, and tutor-submitted stems enter this queue automatically.
  _Avoid_: AI approval queue, bulk approval, generated questions tab

- **AI question stem assessment** — An automated assessment of exact saved question-stem content, composed of shared-stem findings and per-question findings. It may produce verified AI repairs and a current post-repair assessment in one run; a shared-stem change makes every dependent finding stale, while an isolated question change invalidates only that question's finding.
  _Avoid_: AI approval, permanent quality score, generation warning

- **AI assessment run** — The durable background execution that produces an AI question stem assessment without requiring any staff app to remain open. An initial run may assess all questions together to reuse shared context, while a later run targets only invalidated findings. Equivalent requests are deduplicated, superseded results are discarded, and transient failures receive three automatic attempts before the assessment becomes unavailable and offers a manual retry. Reaching the shared UCAT AI daily budget defers the run until the next reset without consuming a failure attempt. Publishing does not cancel a run already requested for the published content; its eventual result remains supplementary and cannot reverse publication.
  _Avoid_: Browser task, foreground review, indefinite retry loop

- **Question stem review cycle** — A period beginning whenever a question stem enters or re-enters `in_review` and ending when it leaves that status. Entering review requests one automatic assessment for the submitted content regardless of its authoring source; relevant saves refresh only invalidated findings, while equivalent requests are deduplicated.
  _Avoid_: Model-change re-review, permanent assessment, app session

- **AI assessment audit record** — The immutable, compact history of a completed or dismissed assessment, including the reviewed content fingerprint and compact snapshot, model provenance, structured findings and suggestions, tutor decisions, and dismissal reasons. It does not retain duplicated image binaries, rendered screenshots, complete prompts, hidden reasoning, or raw provider responses; the current assessment is shown by default while earlier records remain available for audit.
  _Avoid_: Raw AI log archive, duplicated asset history, current assessment

- **Post-publication AI assessment alert** — A deduplicated notification to the tutor who published a stem when an assessment that was still running at publication later returns a Critical finding. It links to the published stem and its AI Review panel but never changes publication state; passes, ordinary concerns, stale results, and provider failures do not send an alert.
  _Avoid_: Automatic unpublish, general assessment notification, provider-failure alert

- **UCAT format check** — A UCAT readiness gate concerning structural requirements such as question and option counts, exact answer-mode labels and ordering, response type, answer scheme, required instructions, explanations, and required visual structure. Format checks are displayed separately from AI findings and do not consume reviewer-model tokens.
  _Avoid_: Category-fit score, AI format opinion, UCAT authenticity assessment

- **UCAT authenticity and task quality** — The judgement-based portion of an AI question stem assessment that evaluates whether the underlying cognitive task, scenario, reasoning demand, wording, and distractors genuinely resemble a fair UCAT question after deterministic format requirements have passed. It does not assess Quantitative Reasoning category fit because QR categories describe information presentation rather than strict question types; deterministic QR category inference remains metadata rather than a quality score.
  _Avoid_: Category format compliance, QR category fit, answer-mode validation

- **AI assessment rubric** — The common review structure covering answer validity; explanation accuracy, clarity, and teaching quality; question clarity and fairness; difficulty and timing; UCAT authenticity and task quality; content appropriateness; and visual integrity. Each applicable category reports Pass, Concern, Critical, Unreviewable, or Not applicable with confidence, evidence, findings, and bounded suggestions; there is no composite numeric quality score.
  _Avoid_: Overall AI score, category-fit score, publication decision

- **Blind question solution** — An answer and concise auditable justification produced from a question stem, question, options, and relevant images without access to the keyed answer, existing explanations, author rationale, or claimed difficulty. An AI question stem assessment compares this independent solution with the keyed answer and teaching explanation in a separate assessment stage.
  _Avoid_: Hidden chain-of-thought, answer-key restatement, single-prompt self-check

- **AI assessment finding** — A review concern or improvement identified by an AI question stem assessment. It is resolved by a verified AI repair or an explicit staff decision; a current unresolved finding prevents publication while staff retain final authority over uncertain changes.
  _Avoid_: Publication readiness issue, automatic rejection, generation gate

- **AI finding dismissal** — A tutor's optional reasoned decision not to act on an AI assessment finding for the exact reviewed content in the current review cycle. Dismissal supports workflow organisation and audit rather than publication permission, and rejecting the associated suggestion does not dismiss the finding. A relevant content change or a later review cycle requires a fresh decision, while the earlier dismissal and reason remain in the AI assessment audit record.
  _Avoid_: Suggestion rejection, permanent suppression, silent override

- **AI assessment suggestion** — An atomic set of bounded edits proposed to resolve one AI assessment finding when the change is not eligible as a verified AI repair. It previews exact before-and-after values and changes saved content only after staff acceptance.
  _Avoid_: Verified AI repair, review note, raw SVG patch

- **UCAT content change** — A recoverable mutation of a saved UCAT aggregate recorded with its exact base and resulting revisions, before-and-after content, operations, provenance, and reversal relationship. Reversal restores the prior content only when doing so cannot overwrite later work.
  _Avoid_: Browser undo, branching version, activity event

- **Pending UCAT content change** — A proposed exact-revision UCAT content change that has not yet been applied or rejected. It is shared staff work visible in the AI Content Changes queue and is distinct from an AI assessment suggestion.
  _Avoid_: Audit suggestion, draft edit, AI assessment suggestion

- **UCAT audit run** — A durable, named quality-audit of a frozen set of UCAT aggregates. It is selecting while targets are still being added, active while agents claim them, then completed or cancelled; by default it may apply valid changes to its frozen targets, while an explicitly proposal-only run creates pending UCAT content changes instead.
  _Avoid_: AI assessment run, AI assessment audit record, question stem review queue

- **Audit run target** — One aggregate assigned to a UCAT audit run, most often a question stem. Its status in that run is pending, in progress, completed, failed, or skipped, independently of the aggregate's content status and of any other run it belongs to.
  _Avoid_: Catalog row, UCAT content change, AI assessment finding

- **Audit target result** — The optional terminal classification of a completed or skipped audit run target: **updated** or **unchanged** when completed, and **suggest delete** or **suggest split** when skipped. Pending, in-progress, and failed targets have no result.
  _Avoid_: Target status, AI review status, content-change status

- **Not audited** — A question stem that is not a target of any selecting, active, or completed UCAT audit run.
  _Avoid_: Failed audit, skipped audit, cancelled-run membership

- **AI visual assessment** — The visual portion of an AI question stem assessment, comparing the original asset, its stored authoring specification and dimensions when available, and its rendered student view. It evaluates content accuracy, legibility, precision fairness, question dependency, and presentation quality; a required visual that cannot be inspected is a high-severity unreviewable finding rather than a pass.
  _Avoid_: Alt-text check, original-image-only review, visual generation gate

- **Reconciliation issue** — A content gap or inconsistency surfaced to tutors for correction, such as a missing question stem category, missing answer explanation, missing question tag, or private stem not assigned to a staff-authored set. A reconciliation issue is resolved by changing the underlying content; it is not the same as AI-generated question stem approval.
  _Avoid_: Approval status, generation warning, validation error

- **Reconciliation issue queue** — The tutor worklist for one kind of reconciliation issue, preserving that issue type's search, filters, ordering, and progress independently from other issue types. The reconciliation overview summarises issue counts and links to queues; it is not itself a combined queue.
  _Avoid_: Reconciliation table, reconciliation tab, combined issue list

- **Potential duplicate candidate** — A pair of question stems in the same UCAT section surfaced for tutor review because their normalized stem text meets the tutor-selected similarity threshold. Questions, answers, and explanations are shown to inform the tutor's choice but do not determine candidacy or produce a suggested action. The tutor may merge either stem into the other or delete either stem; leaving the pair unchanged leaves it in the queue.
  _Avoid_: Confirmed duplicate, duplicate question, merge recommendation

- **AI-generated question stem** — A UCAT question stem produced by an AI generation workflow. It is expected to be close to publishable and enters the in-review lifecycle stage automatically, but remains unavailable to students until published by a tutor.
  _Avoid_: Auto-published question, synthetic question

- **AI lesson text drafting** — A tutor-requested draft or rewrite of a learning module text block. It uses the surrounding lesson, the tutor's teaching intent, and the block's intended lesson position as context; may produce rich-text teaching structure such as headings, lists, emphasis, and tables; updates only the tutor's unsaved lesson draft until the tutor accepts and saves; and does not itself approve or publish learning content.
  _Avoid_: Auto-authored lesson, published AI lesson, question generation

- **AI question rewrite** — A tutor-requested stem-level rewording of source-derived UCAT content that preserves the same tested skill, answer logic, correct answer, explanation meaning, section, category, tags, difficulty, and time burden while substantially reducing source-text similarity for tutor review. It should change incidental names and named entities while keeping them consistent across the stem, questions, and answer options. It returns an inline part-by-part preview that the tutor must explicitly accept or reject before applying, and uses the shared UCAT AI provider, model profile, budget, and usage logging controls.
  _Avoid_: Regeneration, new question generation, answer-key generation

- **AI answer explanation** — A tutor-requested, fill-missing-by-default student-facing explanation for a UCAT question that already has answer choices and a selected correct answer. It teaches how to solve the question using the stem, question text, all answer options, and the selected correct answer. Single-choice and Situational Judgement rating schemes require one question-level explanation. Decision Making binary placement and Situational Judgement most/least placement require an explanation for every option and may also include an optional question-level strategy explanation. For Verbal Reasoning questions, generated explanations cite the relevant passage paragraph number when they quote, paraphrase, or rely on textual evidence. Generated missing explanations are written directly into empty explanation fields for tutor review and editing unless the AI flags the selected answer or question as likely flawed; flagged questions are left unfilled and surfaced to the tutor with the suspected issue, suggested correction, and an accept-change action when the AI can identify a corrected answer and explanation. The tool uses the shared UCAT AI provider, model profile, budget, and usage logging controls.
  _Avoid_: Answer generation, solution key parsing, question rewrite

- **AI question writing** — A tutor-requested extension of an existing multiple-choice UCAT question stem with one additional question, answer options, one selected correct answer, and a student-facing explanation. It uses the existing stem as the source of facts, avoids duplicating existing questions, and applies the shared UCAT AI provider, model profile, budget, usage logging, and database-backed generation prompt layers for the stem's section, category, and question tags.
  _Avoid_: New stem generation, question rewrite, answer explanation fill

- **Generation brief** — The structured intent for producing AI-generated UCAT content, including section, stem category, target skill tags, difficulty, time burden, format constraints, and optional calibration examples. A generation brief defines what should be created; source examples are optional style calibration and should not be required or copied.
  _Avoid_: Prompt, source stem selection

- **UCAT AI model profile** — An admin-managed provider/model configuration available to UCAT AI workflows, with inference defaults such as model ID, temperature, and maximum completion tokens. Workflows assign enabled profiles to roles such as generation, blind question solving, or assessment; prompt instructions do not belong to a model profile.
  _Avoid_: Generation model profile, prompt profile, UCAT model config

- **Generation system prompts** — The model-independent base and role instructions used by UCAT generation, such as writer, planner, critic, and rewriter instructions. They are edited independently from UCAT AI model profiles and shared across enabled models.
  _Avoid_: Model prompt, prompt profile

- **UCAT AI provider** — An admin-approved model provider available to UCAT AI workflows and identified by its endpoint and secret reference. UCAT AI workflows must not be coupled to one provider.
  _Avoid_: OpenRouter-only integration, hard-coded model

- **UCAT AI settings** — The admin-web settings area for managing UCAT AI providers, model profiles, workflow role assignments, generation prompts, scoped prompt layers, budgets, and run limits. This is separate from score projection settings, which control score projection assumptions.
  _Avoid_: UCAT model config, tutor prompt settings

- **Layered generation prompt** — The combined instructions used for AI generation, assembled from generation system prompts, UCAT section, stem category, question tags, and optional run instructions. Model selection is independent. Admin-managed layers define the stable quality contract; tutor-entered run instructions refine a single generation run without replacing that contract.
  _Avoid_: One big prompt, tutor system prompt

- **Generated content block** — A structured content unit returned by AI generation before conversion into the editor format, such as a paragraph, table, or image request. Generated content blocks are validated and converted by the app instead of asking the AI model to produce raw editor JSON.
  _Avoid_: ProseMirror output, raw rich text JSON

- **Image generation request** — A generated content block that asks the app to create a data-bearing visual asset for a UCAT stem. Image generation is allowed only when the selected stem category warrants visual content, and the generated image spec must be validated against the question and answer logic before the asset is used.
  _Avoid_: Image-dependent VR, image-only table

- **Deterministic exam visual** — A data-bearing UCAT visual asset rendered by the app from a structured spec, such as a QR chart, DM Venn diagram, or simple schematic map. Deterministic exam visuals are preferred over generative image models whenever exact labels, values, and relationships matter.
  _Avoid_: Freeform generated chart, decorative diagram

- **Data-aware chart editing** — Tutor changes to a deterministic chart's source values, labels, scales, legend, colours, or dimensions while the chart's marks remain derived from its data and scales.
  _Avoid_: Freeform Vega editing, dragging data marks

- **AI image revision** — A tutor-directed generative edit that uses an existing non-deterministic image together with its full question-stem context. The result is previewed before the tutor accepts it into the draft.
  _Avoid_: Text-only regeneration, immediate image replacement

- **Editable visual conversion** — Tutor-reviewed replacement of a legacy rendered exam visual with a deterministic exam visual whose structured source can be edited. Conversion is not assumed to recover the legacy visual losslessly.
  _Avoid_: SVG reverse-engineering, automatic legacy migration

- **Manual visual edit** — A tutor's direct change to an exam visual, treated as a human-review override of automatic visual-placement validation. Validation findings may inform the tutor but do not prevent the edit from being applied.
  _Avoid_: Generated-candidate validation, blocked human override

- **UCAT-realistic source visual** — A data-bearing UCAT visual that should be indistinguishable from source material in a real UCAT-style question while remaining logically auditable. It may be a chart, table, Venn/set diagram, map, timetable, or mixed source panel; visual style and layout are part of the tested data-interpretation burden, not decoration.
  _Avoid_: Generic chart, template diagram, decorative source image

- **Set-region expression** — A semantic label for one region of a Decision Making set diagram, defined by which sets are included and which sets are excluded. Set-region expressions describe the logical region that a number belongs to; they are separate from the visual shape layout used to draw the diagram.
  _Avoid_: Venn template slot, fixed diagram template

- **Generation candidate** — One AI-produced answer to a generation brief. The current synchronous workflow generates one candidate for each requested question stem and applies deterministic gates before tutor review.
  _Avoid_: Final generated question, published generated question

- **Generation gate** — A validation check applied to generation candidates before tutor review. Blocking gates reject candidates that break hard UCAT format or answer-validity rules; warning gates surface likely quality issues while still allowing tutor review.
  _Avoid_: Tutor approval, publish approval

- **Generation warning** — A non-blocking quality issue shown during tutor review of an AI-generated question stem. Warnings should appear as lightweight summary and inline badges, with detail available on demand.
  _Avoid_: Rejection reason, validation error

- **Generation metadata** — Audit information stored with an AI-generated question stem, such as UCAT AI model profile, system-prompt version, provider/model, generation brief, source stem IDs, gate results, warnings, usage, generated-at time, and generated-by tutor. Raw prompts and provider responses are not retained by default.
  _Avoid_: Full prompt log, provider transcript

- **Generation solver check** — A generation gate where a separate solver or critic attempts the generated UCAT question independently of the writer's rationale. Solver disagreement blocks high-confidence objective errors, such as QR arithmetic or DM logic mistakes, and warns on plausible ambiguity in more subjective areas such as Situational Judgement or some Verbal Reasoning items.
  _Avoid_: Answer key generation, tutor review

- **UCAT AI budget** — The shared admin-managed limit on UCAT AI cost or volume, such as daily spend and token usage. Automatic assessments, generation, and tutor-requested AI tools consume the same budget; operation-specific run limits may still constrain shapes such as the number of requested stems without creating separate spending pools.
  _Avoid_: Automatic-review budget, tutor quota, student quota

- **Generation similarity gate** — A generation gate that rejects disguised clones of selected source examples or existing UCAT content, such as reused scenario premises, near-identical data relationships, near-identical question wording, or high text overlap. Shared UCAT archetypes, broad topics, calculation skills, passage genres, generic table/chart dimensions, incidental answer-key patterns, and repeated ordinary names or places are acceptable and should not be rejected by themselves.
  _Avoid_: Answer pattern check, topic uniqueness, generic layout check

- **Answer mode** — The answer-option pattern required by a UCAT stem category, such as Verbal Reasoning Reading Comprehension using four options or True, False, Can't Tell using three fixed options. It is distinct from Response type: answer mode describes the available responses, while Response type describes how the student interacts with them.
  _Avoid_: Question category, Response type

- **Response type** — The candidate-facing interaction used to answer a UCAT item: multiple choice or drag and drop. A Response type may be shared by different Question stem categories and does not by itself define the answer payload, validation rules, or scoring scheme. Exam-like drag-and-drop questions require the same physical pointer-placement gesture documented for the live UCAT rather than a click-to-place or keyboard substitute.
  _Avoid_: Question type, item type, Question stem category, answer mode

- **Answer scheme** — The fixed UCAT response contract that defines an item's answer shape, completeness rules, canonical persistence, scoring, and review behavior. The supported schemes are single choice, Situational Judgement rating, Decision Making binary placement, and Situational Judgement most/least placement; Question stem category may supply an authoring default but never controls runtime behavior.
  _Avoid_: Question type, Response type, category-driven scoring, configurable rules engine

- **Question difficulty target** — A coarse generation target for how hard a UCAT question should be: Easy, Medium, Hard, or Mixed. Difficulty targets apply to individual questions, with stem-level and batch-level defaults available for convenience; Mixed batches should distribute generated questions around the estimated difficulty spread of real UCAT questions rather than producing one uniform level.
  _Avoid_: Exact score, rank

- **Question time burden target** — A coarse, section-relative generation target for UCAT question time burden: Low, Medium, High, or Mixed. Time burden targets apply to individual questions, with stem-level and batch-level defaults available for convenience; they influence processing load such as passage reading, DM reasoning, or interpreting QR data without defining universal second ranges.
  _Avoid_: Time limit, section timing

- **Generation diversity plan** — A behind-the-scenes plan for varying generation candidates within a batch, including scenario domains, question archetypes, distractor types, difficulty, time burden, and repeated wording patterns. Tutors influence diversity through broad targets such as Mixed difficulty or run instructions rather than detailed controls.
  _Avoid_: Randomness, prompt temperature

- **Question stem category** — A single label describing the UCAT item type or broad stem format within its UCAT section. It describes what kind of task is assessed, independently of the Response type used to answer it; for example, Decision Making Syllogisms and Interpreting Information and Drawing Conclusions are distinct categories that both use drag and drop.
  _Avoid_: Topic, tag, data subtype

- **Decision Making item type** — One of the six candidate-facing Decision Making Question stem categories in the UCAT ANZ question tutorial: Syllogisms, Logical Puzzles, Recognising Assumptions, Interpreting Information and Drawing Conclusions, Venn Diagrams, or Probabilistic and Statistical Reasoning. Syllogisms and Interpreting Information and Drawing Conclusions use drag and drop; the other four use multiple choice.
  _Avoid_: Evaluating Arguments (historical umbrella construct), Pearson technical-report analysis labels as product taxonomy

- **Situational Judgement item type** — One of three Situational Judgement Question stem categories: How Appropriate, How Important, or Most/Least Appropriate. A rating stem contains one to six questions using its fixed four-option scale. A Most/Least Appropriate stem contains one combined drag-and-drop question with exactly three actions and two distinct required placements; it remains a distinct category so tutors and set-building rules can count and compose this item family independently.
  _Avoid_: Most Appropriate category, Least Appropriate category, Most/Least Important

- **UCAT response inference** — The authoring classification process that independently infers Question stem category, Response type, Answer scheme, and answer key from structural content and answer evidence, then reconciles the results. Certain evidence may prefill a value; strong evidence requires review confirmation, weak or missing evidence requires selection, and conflicting evidence blocks import until resolved.
  _Avoid_: Category-to-type inference, answer-pattern category inference, silent fallback

- **UCAT exam blueprint** — A versioned, test-year-specific composition policy for a full UCAT mock, defining its fixed section order, section question totals, timings, stem or question-unit targets, and optional category composition ranges. Official question totals and answering times are publication blockers; category ranges and questions-per-stem remain visible warnings. Blueprint constraints apply to full mocks rather than focused practice sets and distinguish official test-level requirements from Altitutor-authored composition policy.
  _Avoid_: Category quota, universal set rule, timeless UCAT format

- **UCAT exam blueprint version** — An immutable snapshot of one UCAT exam blueprint. Revising a version creates the next version for that test year; existing mocks and compliance audits retain the version they explicitly selected. A category composition constraint may be omitted, but when present it defines a minimum and maximum plus an optional ideal count for one canonical section category.
  _Avoid_: Editable historical blueprint, active blueprint, global default blueprint

- **Answer option** — One selectable response for a UCAT question.

- **Question tag** — A question-level content label describing the skill or topic tested by a UCAT question. Verbal Reasoning reading skills belong here rather than in question stem categories; Decision Making tags describe reusable subskills and wording traps because its categories already cover broad formats; Situational Judgement uses practical scenario tags alongside cross-cutting ethical principle tags.
  _Avoid_: Category, stem type

- **Target question tag** — An optional question tag included in a generation brief to steer AI-generated questions toward specific skills or topics. When target tags are provided, generation gates should check whether the candidate fits them; when omitted, tags may be suggested after generation.
  _Avoid_: Required tag, stem category

- **Stem editor** — The tutor-web workflow for creating or updating a question stem and its nested questions. A single split layout replaces the former separate form and preview modes: UCAT engine chrome on the left (view or inline edit) and a properties column on the right (question navigation card, stem fields, per-question fields, view/edit toggle). All content editing — stem text, question text, answer options, correct answer, and explanations — happens inline on the left in edit mode; the right column holds metadata only. Explanation fields follow the Answer scheme: single-choice and Situational Judgement rating use a required question-level explanation, while placement schemes require per-option explanations and may include an optional question-level strategy. The exam chrome footer (Previous / Next) drives the active question; the right-column navigation card can jump to any question. The in-chrome Navigator overlay is not shown in the stem editor.
  Used in the stem dialog and the full-page stem detail route (`/ucat/questions/[id]`) with the same layout. Opens in **edit mode** by default. **View mode** is read-only engine preview with an optional show/hide-answer toggle in the right column; **edit mode** always shows answers. View/edit and show/hide-answer controls live in the right column, not the dialog header.
  Selecting a category for new content supplies its valid Response type and Answer scheme defaults. Changing category on existing content never silently resets questions, options, scheme, or answer key; incompatible content remains unpublishable until the tutor explicitly applies the expected response contract and confirms any transformation. The right column is ordered top-to-bottom: view/edit toggle, show/hide answer (view only), question navigation card, AI actions, stem properties, question properties (active question).
  The right-column **question navigation card** lists all questions in the stem, supports jump navigation (synced with the exam chrome footer), and hosts add/delete question actions within the active Answer scheme's cardinality rules. Answer options and placement actions are edited inline on the left in edit mode.
  _Avoid_: Question editor, stem dialog form

- **Bulk import** — A tutor workflow for quickly turning pasted source exam content into saved UCAT question stems. Its review step supports stem-level Bulk-import decisions, direct editing, and asynchronous Duplicate candidate previews; it does not wait for AI review. AI authoring tools may assist an individual expanded stem, while durable AI review happens after eligible content enters the Question stem review queue.

- **Syllogism image options table** — A Decision Making syllogism source format where the five conclusion statements are supplied as text inside an image of a five-row table rather than as selectable text. The five statements are still answer options for one syllogism question; the image is not a separate question stem or diagram.
  _Avoid_: Syllogism diagram, image question

- **Item-stem numbered Decision Making document** — A Decision Making bulk import source format where a number marker starts a whole item block rather than the question prompt itself. In this format, the item block contains the setup/stem first, and the final paragraph before the answer options is the question prompt.
  _Avoid_: Stem-numbered question, numbered stem question

- **Repeated-stem numbered Quantitative Reasoning document** — A Quantitative Reasoning bulk import source format where each numbered item repeats the same stem/setup before its own question prompt and answer options. Consecutive items with structurally identical stems should import as one question stem with multiple questions, even when repeated pasted images or tables receive different temporary file IDs.
  _Avoid_: Duplicate stem import, QR stem-numbered question

- **Separate stem document (bulk import)** — A bulk import input mode where question stems are pasted from one document and questions from another. Each parsed stem is paired with its own question paste area in one scrollable step. The paste-stems step shows live stem count, truncated previews, and in-editor markers at each split boundary. Per-stem question pastes are parsed questions-only; stem-like content in a question paste triggers a row warning. Uses a six-step wizard (section → paste stems → per-stem questions → answers → review → create set). The default combined-document flow uses five steps (section → paste document → answers → review → create set).

- **Stem split marker** — A delimiter in a separate stem document that begins a new question stem. Marker lines are not included in stem text; content before the first marker is discarded. Numbers need not be consecutive or start at 1. Keyword mode: tutor supplies a prefix (e.g. `Prompt`); split at lines matching prefix + number. Stem-numbers mode: split at line-start `N.` or `N)` only (numbered lists inside passage text do not split). Line-breaks mode: split after N consecutive blank lines (whitespace-only lines count); if none found, treat as one stem and warn.
  _Avoid_: Stem keyword, passage header

## Staff pay tiers

- **Pay tier** — A numbered step on the organisation’s single pay ladder. Each tier has a canonical base hourly rate stored in Altitutor (not synced to QuickBooks automatically).

- **Tier requirement** — A configurable threshold attached to tier _N_ that must be met before a staff member may advance from tier _N_ to tier _N+1_. Requirements are optional per metric; unset kinds do not apply.

- **Eligible for review** — All configured requirements for the next tier are satisfied (including metric overrides). Eligibility does not imply promotion.

- **Tier promotion review** — An admin decision recorded after a check-in: `approved`, `deferred`, or `not_ready`. Only `approved` increments `current_tier_number`. May be linked to a `CHECK_IN` session.

- **Metric override** — An admin-entered additive amount on a stable metric key (e.g. pre-system classes taught), stored in `staff.metric_overrides` JSON.

- **Employment started at** — The date used for tenure requirements; defaults to staff `created_at` and may be edited by admin for migration.

## Projects

- **Work priority** — The shared Task, Issue and Project scale: No priority (0), Urgent (1), High (2), Medium (3), Low (4). Existing and new Issues default to No priority until a staff member sets it.

- **Staff procedure document** — Altitutor guidance for staff carrying out work such as communications, operations, building management and marketing. These documents are distinct from development-team documentation and AI-generated business strategy reports.
  _Avoid_: Business strategy report, development specification

- **Project** — A unit of internal Altitutor staff work.
  _Avoid_: Task, Issue

- **Project member** — A staff person involved in a Project. Membership is what makes the Project appear on that person's dashboard and in involvement filters.
  _Avoid_: Assignee, collaborator, contributor, participant

- **Project lead** — The at most one Project member designated as accountable for a Project. Designating a lead always makes them a Project member; clearing or replacing the lead does not remove their membership.
  _Avoid_: Project owner, assignee

## UCAT online access

- **UCAT Free** — The default online entitlement for a signed-up UCAT student. Grants access to online product areas within configurable, independent usage quotas per area. Does not require a Stripe subscription. A quota of zero for an area means UCAT Free students cannot start that activity.
  _Avoid_: Free trial, free plan

- **UCAT Unlimited** — Unlimited online access to all UCAT product areas while a paid Stripe subscription is active or temporarily `past_due` during failed-billing recovery (or an equivalent entitlement is in place). Includes practice-day billing discounts. The middle paid tier on the subscribe page.
  _Avoid_: UCAT Pro (former name for this tier), online tier

- **UCAT Pro** — Everything in UCAT Unlimited, plus human support entitlements: one online training workshop per month, on-demand help from tutors, and one 1-1 performance review per month. The top paid tier on the subscribe page; requires its own Stripe product.
  _Avoid_: Premium, coaching tier

- **Sign-in method** — A way a person authenticates to one Student account: email and password, Google, or Apple. A Student account may have multiple sign-in methods; connecting or removing one does not merge, replace, or delete the Student account or its learning history.
  _Avoid_: Social account, linked account, separate account

- **Signup onboarding** — The required first-time sequence for a Student establishing an Altitutor UCAT relationship, whether the Student identity is new or already has another Altitutor relationship. Steps: (1) confirm student details against the immutable authenticated email, (2) establish email-and-password sign-in when it is not already available, (3) complete or explicitly skip the Guided UCAT sampler, and (4) choose UCAT Free or a paid subscription. Google or Apple may authenticate the initial signup and provide the default email. A Student account with a server-verified Apple sign-in method skips password setup, including when resuming onboarding from that step. A student with clear paid intent may complete checkout before the sampler and return to it afterward. A student with a pending referral gift sees that it is waiting before the sampler and may accept it immediately, while the full gift or plan decision remains the final signup step. `/subscribe` remains for returning students managing or changing plans, not first-time gating.
  _Avoid_: Onboarding flow, signup wizard

- **UCAT signup eligibility** — A new or existing Student identity may establish an Altitutor UCAT relationship after authentication. An identity linked to an active or trial staff relationship cannot enter Student signup onboarding; an inactive former staff relationship does not by itself make a person ineligible.
  _Avoid_: Auth-user eligibility, account-type check, staff-to-student conversion

- **Signup onboarding gate** — While signup onboarding is incomplete, the student may only reach `/signup/complete` (and auth/API paths required for the wizard). All other app routes redirect to `/signup/complete` at their persisted step. `/subscribe` is not part of first-time gating. Legacy accounts with plan choice recorded but no new completion flag are treated as fully onboarded.
  _Avoid_: Onboarding redirect, subscribe gate

- **Signup onboarding transitions** — Step changes use horizontal slide + fade (~250ms) via `framer-motion`, with the step card as the animated unit. Respects `prefers-reduced-motion`.

- **Guided UCAT sampler** — The short, sequential first experience of Verbal Reasoning, Decision Making, Quantitative Reasoning, and Situational Judgement during Signup onboarding. It uses authentic question controls, adapts the amount of guidance to the student's stated familiarity, and teaches controls in the section where they are useful. It is unscored, consumes no quota, creates no Attempt evidence, and must not be described as a diagnostic.
  _Avoid_: Diagnostic test, scored attempt, question-engine tour

- **Contextual app tutorial** — A first-visit, replayable walkthrough that explains one stable area of Altitutor UCAT and may ask the student to use a real highlighted control. It is separate from Signup onboarding and the Study guidance orb. Completing a tutorial may tick a matching UCAT activation checklist item; the tutorial still owns completion and replay.
  _Avoid_: Signup onboarding, activation task, Study guidance, Guided UCAT sampler

- **Question-interface tutorial** — The Contextual app tutorial for the question engine. New and familiar students receive the full walkthrough of official UCAT controls plus Altitutor extras; experienced students receive the Altitutor-controls walkthrough only. Completing either walkthrough finishes the matching UCAT activation checklist item and unblocks the first real attempt.
  _Avoid_: Guided UCAT sampler, question-engine tour as a sampler synonym

- **UCAT activation checklist** — The temporary dashboard checklist that follows Signup onboarding and leads a new student through finishing setup: UCAT year and target, Study plan choice, the Question-interface tutorial, a first real question, and referring a friend. It supports the Study plan's next recommendation rather than acting as a second plan, and disappears after completion.
  _Avoid_: Product tour, permanent task list, second Study plan

- **Section score estimate** — The app's current estimate of a student’s latent UCAT cognitive-section score on the 300-900 scale at a point in time. It is derived from attempt evidence and should be treated as uncertain, not as a known score.
  _Avoid_: Predicted section score, known section score

- **Attempt evidence** — A scored student performance observation that can contribute to a section score estimate, such as a mock section attempt, set attempt, or aggregated practice attempt group. Very small practice samples are not attempt evidence until grouped into a minimally meaningful section-level observation.
  _Avoid_: Individual practice question as score evidence, raw attempt

- **Evidence weight** — The relative influence an attempt evidence item has on a section score estimate. It reflects exam-likeness, timing conditions, recency, and evidence volume rather than treating every observation as equally reliable.
  _Avoid_: Attempt count, raw average weight

- **Effective practice** — The amount of future practice expected to improve a section score estimate after accounting for diminishing returns from very high raw practice volume. It should not assume unlimited improvement from doing more questions.
  _Avoid_: Raw question count, study time

- **Score trajectory** — A projection of future section score estimates over dates. It is driven by effective practice and bounded by a projected ceiling rather than by calendar time alone.
  _Avoid_: Time-only prediction, guaranteed score path

- **Score projection** — The UCAT feature that shows current section score estimates and fixed-horizon score trajectories from attempt evidence. It does not create a study plan, depend on target scores, or depend on a test date.
  _Avoid_: Study planner, goal tracker, target prediction

- **Score projection snapshot** — The trusted total score estimate actually shown to a student on a calendar day, stored at most once per day in the student's timezone. Completed Attempt evidence requests a coalesced snapshot refresh; displaying Progress or the dashboard only reads the latest compatible snapshot and never runs the projection model. Snapshot history must not be reconstructed later using a newer model.
  _Avoid_: Recomputed historical prediction, attempt average

- **Dashboard trajectory** — The dashboard presentation that overlays a UCAT preparation goal, Study-plan mocks when applicable, and an exact test date on the independent Score projection. The dashboard canvas shows at most 60 days of trusted snapshot history and the next 120 days of bounded projection so `Today` stays in a consistent position. It may describe exam-day progress only when the date is known, the projection has sufficient evidence, and the date falls inside the configured forecast horizon; otherwise it shows baseline progress or a Bounded outlook. Its `Why` insight may report stored improvement or a section-to-section-target gap, but must not claim that a section caused a precise total-score deficit.
  _Avoid_: Guaranteed target path, sample personalised data, indefinite extrapolation

- **Bounded outlook** — Dashboard trajectory when exam-day progress cannot be described: year-only timing, or an exact test date beyond the forecast horizon. It shows the next 120 days without an on-track judgement; its Why insight reports stored improvement or a section-to-section-target gap when those exist, and otherwise explains the bound.
  _Avoid_: On-track without a date, exam-day forecast, set-test-date as the primary Why

- **Study plan** — An optional personalised calendar of UCAT study tasks generated through the student's test date from their UCAT preparation goal, score projection, and available study days. It adapts session composition and normally increases practice as the test approaches. It is recalculated when progress or planning inputs materially change; it is separate from Score projection and must not present target attainment as guaranteed. A student without a Study plan does not see its calendar or navigation entry.

- **Study-planning eligibility** — Whether an enabled Study plan may receive scheduled recalculation. Eligibility requires completed setup, an Altitutor UCAT Online product relationship, and a preparation cycle that has not ended; it is independent of subscription tier and recent engagement. An exact test date ends eligibility after that date, while year-only timing remains eligible through the end of the whole configured testing window or, when no window is configured, through the end of that calendar year.
  _Avoid_: Active Student, paid Student, Study plan enabled

- **Recent UCAT engagement** — An authenticated visit to Altitutor UCAT within the preceding fourteen days. It determines whether scheduled maintenance is currently worthwhile, not whether the Student owns an Online product relationship or may access their persisted Study plan.
  _Avoid_: Active Student, last login, subscription activity

- **Active Study-plan generation** — The sole current generated schedule presented to and reconciled for a Student. Earlier generations are superseded historical records and must not independently trigger current-plan maintenance.
  _Avoid_: Latest plan row, enabled Study plan, active Student

- **Abandoned Study-plan draft task** — Future work from a superseded Study-plan generation that was invalidated before becoming due and has no start, completion, skip, partial-progress, or matched-activity evidence. It is disposable schedule material rather than Student preparation history.
  _Avoid_: Missed task, historical task, incomplete task
  _Avoid_: Score projection, fixed timetable, target guarantee

- **Study guidance orb** — The compact guide that is available throughout UCAT study except during an active attempt. It expands from the same unobtrusive orb on mobile and desktop and shows a primary next step plus a less prominent secondary step. It follows today's scheduled work when a Study plan is enabled and follows Next-step guidance otherwise. A dismissible prompt may announce changed guidance without removing that guidance from the expanded orb.
  _Avoid_: Desktop study-plan panel, chatbot, permanent notification banner

- **Next-step guidance** — The rolling pair of suggested activities shown to a student without a Study plan. It is not a hidden calendar and has no forecast, missed-work catch-up, or dated task debt. The primary item is the best immediate action and the secondary item is the next candidate in the same ordered queue. Exact incomplete Attempt review takes priority; otherwise the first guidance visit in the student's calendar day begins with their least-played Skill trainer. Later guidance uses reliable weakness evidence and the student's preparation stage, favouring learning and targeted practice earlier and exam-like sets or mocks closer to the test. Sparse Question-tag evidence must not create a confident weakness by itself.
  _Avoid_: Recommendations mode, hidden Study plan, rolling calendar

- **Study-plan preference** — The student's choice to use a Study plan or have no Study plan. Turning it off retires future scheduled work without deleting completed activity, historical plans, the UCAT preparation goal, or Score projection evidence. Turning it back on creates a fresh future plan from current evidence and planning availability rather than reviving stale scheduled tasks.
  _Avoid_: Permanent opt-out, deleting plan history, recommendations plan

- **Study plan activation setup** — The strongly encouraged but optional setup that first asks whether the student wants a Study plan, then always captures their UCAT preparation goal. Only students choosing a Study plan are asked for available study days. A student who is unsure may start with a clearly labelled working target. The student may defer setup and reach the dashboard.
  _Avoid_: Required signup step, diagnostic, full settings form

- **UCAT preparation goal** — The student's overall cognitive target score and test timing: an exact UCAT test date when booked, otherwise the test year. It exists with or without a Study plan and supports dashboard goal presentation and score-projection context; students do not enter target section scores. Situational Judgement is excluded from the cognitive total.
  _Avoid_: Study-plan-only target, section target inputs, guaranteed score

- **Available study day** — A weekday the student explicitly permits the Study plan to schedule. The planner owns phase-appropriate session composition and may use fewer selected days, especially when the test is distant.
  _Avoid_: Required study day, booked session, tutoring availability

- **Study availability** — The weekdays a student permits the Study plan to use. When too few days are selected for the current phase, the student still receives the best plan possible together with non-blocking guidance to add a day; only zero selected days prevents plan generation.
  _Avoid_: Study capacity, minutes availability, daily time limit
  _Avoid_: Required workload, guaranteed improvement threshold, minimum subscription usage

- **Study plan test timing** — The student's exact UCAT test date when booked, or their test year while no exact date is available. Year-only planning is the normal pre-booking state: the plan uses the midpoint of that year's admin-configured testing window as a clearly labelled provisional planning date and does not ask the student to predict an early, middle, or late sitting. When bookings open, the app prompts for the booked date and recalculates all future Study plan work after it is supplied.
  _Avoid_: Required exact date, hidden assumed date, student-predicted test window

- **Study plan target** — The student's single target for the overall cognitive UCAT score. The Study plan dynamically distributes the required improvement across Verbal Reasoning, Decision Making, and Quantitative Reasoning using current Section score estimates and realistic improvement potential; students do not enter target section scores. Situational Judgement is excluded from this total and managed through a separate automatic goal.
  _Avoid_: Target section inputs, Situational Judgement in total, guaranteed target score

- **Study plan Situational Judgement goal** — The automatically managed standard used to prescribe Situational Judgement learning and practice without adding another onboarding input. It uses Situational Judgement performance evidence and a system-configured readiness standard, but neither contributes to nor competes with the Study plan target.
  _Avoid_: Overall-score contribution, student-entered SJ target, ignored section

- **Study plan rebalancing** — The bounded adjustment made by a weekly or material-event generation from current readiness, completed activity, and Missed exposure debt. Rollover records missed work when the next planned study day begins without regenerating the future calendar, while opening the Study plan remains read-only.
  _Avoid_: Backlog rollover, catch-up workload, plan failure

- **Missed exposure debt** — A capped planning signal created by missed non-optional Practice, expressed against its section or category rather than as unfinished task volume. Replacement scheduling reduces it and equivalent completed Practice reduces it further; it never becomes a carried task backlog or independently triggers full generation.
  _Avoid_: Missed-task backlog, overdue workload, automatic catch-up task

- **Carry-over study task** — Incomplete work from the most recent planned study day that remains actionable through intervening rest days. It is retired into missed-work history only when the next day containing planned work begins, so completing it on a rest day prevents Missed exposure debt without moving its scheduled date.
  _Avoid_: Rescheduled task, next-day backlog, extra-study task

- **Practice prescription** — The Study plan's scheduled intent for a Practice task: its section or category objective, dose, and pace. It may consult compact global availability to avoid impossible prescriptions, but it does not load Student-specific catalogue inventory or preselect exact Question stems.
  _Avoid_: Preselected question list, practice-session snapshot, catalogue bundle

- **Practice launch fulfilment** — Selection of the best currently accessible whole Question stems when a Student starts a Practice prescription, including unanswered or incorrect preference and bounded fallbacks. The resulting exact stem snapshot belongs to the resumable Practice session, not to future Study-plan generation.
  _Avoid_: Plan generation, future question reservation, per-plan catalogue inventory

- **Learning task ownership** — Learning progress launched from a Study-plan task belongs only to that task identifier. Progress started outside the Study plan may reconcile only the earliest applicable active task for the same module; completing the module skips other untouched future copies rather than completing them all.
- **Study-plan task fulfilment** — One completed activity satisfies at most one planned prescription. Completing an exact Set or Mock early completes its matching task; completing a Learning module completes its owning task while untouched later prescriptions for that non-repeatable module become obsolete rather than creating duplicate completion credit.
  _Avoid_: Module-wide task completion, progress copied to future tasks, generation-wide learning match

- **Equivalent study activity** — In-app study completed outside a Study plan action that sufficiently matches a planned task's activity type, section or skill focus, timing mode, and required volume. It may automatically satisfy that task so the student is not asked to repeat substantially the same work. Non-equivalent extra activity still contributes to progress evidence and later plan recalculation but does not complete an unrelated task.
  _Avoid_: Any activity counts, plan-only activity, duplicate required practice

- **Partial study task completion** — Recorded credit when a student completes some but not all of a Study plan task's measurable volume without retaining an active resumable Attempt. The task remains visibly partial and may roll over as missed work; a partly completed Learning module is instead Active Study-plan work because its saved progress is resumable. A mock or benchmark is complete only when its required Attempt is finalized.
  _Avoid_: Failed task, automatic completion, remaining-work rollover

- **Active Study-plan work** — A scheduled task backed by an activity the student can resume, such as saved Learning-module progress or an active Practice, Set, or Mock Attempt. It remains ahead of each day's new tasks until completed or explicitly discarded; Skill-trainer Attempts are never resumable.
  _Avoid_: Any started task, partial task, carried task

- **Study-plan activity exit** — Leaving or discarding an activity from within its own experience ends its current Attempt and returns its scheduled task to an unstarted state. It does not complete or skip the task; ordinary rollover may later skip it when a subsequent planned study day begins.
  _Avoid_: Skip task, discard carried task

- **Study plan task controls** — The intentionally limited actions available on generated work. An unstarted task may be started or skipped; Active Study-plan work may be continued or discarded, which ends its resumable Attempt and skips that scheduled task. Skipping a Learning task never marks the Learning module itself complete or excluded, so an incomplete module may be prescribed again. Students edit planning inputs such as availability, test date, and target score rather than manually moving, rewriting, or swapping generated tasks.
  _Avoid_: Timetable editor, drag-and-drop plan, task swap

- **Study plan quota handling** — The Study plan prescribes the same academically appropriate work regardless of Online access tier; it is not weakened to fit UCAT Free quotas. A Free student can see the complete plan and complete tasks while quota remains. A task blocked by quota remains visibly locked with its reset or upgrade action, is not counted as missed, and may contribute to an access-risk warning when the target workload cannot be executed.
  _Avoid_: Paid-only hidden plan, quota-sized academic plan, locked task as non-adherence

- **Study plan calibration phase** — The opening phase used when a student has insufficient Attempt evidence for confident personalisation. It begins immediately and emphasises learning modules, short representative practice, and frequent review rather than requiring a diagnostic mock. Existing history may shorten or bypass calibration. A first mock is scheduled only after the student demonstrates reasonable familiarity with the question types, not merely because a convenient weekday arrives.
  _Avoid_: Mandatory diagnostic mock, first-week mock, unpersonalised permanent plan

- **Module-linked practice** — Learning-phase Practice prescribed immediately after a Learning module to apply that module's methods, followed by its Review as one indivisible same-day Learning loop. It always matches the module's section, is restricted to the module's categories when any are configured, and preferentially draws whole stems containing unattempted questions from the module's tags without allowing one configured category or tag to crowd out the others; its exact resumable stem snapshot is fixed when the Student starts it. If strict content is insufficient, the dose shrinks and the Preparation sandbox reports the gap rather than escaping the categories or splitting a stem. A day may contain multiple complete loops when availability or test proximity warrants it.
  _Avoid_: Same-section practice, preselected future question list, extracted question without its stem

- **Learning module sequence** — The authored depth-first progression of lesson modules within one UCAT section, using parent and child `index` values and ignoring folder nodes as tasks. The Study plan rotates fairly among cognitive sections still in Learning, then prescribes the chosen section's earliest incomplete Essential lesson; only after that section's Essential tier is exhausted may its Recommended tier be considered in authored order. Rotation chooses the least recently served eligible section, then the section needing most support, then canonical section order. A stable identifier is only a final tie-breaker for invalid duplicate indices.
  _Avoid_: Global cross-section lesson order, weakness-ranked lesson order, UUID order

- **Recommended learning module** — A Learning module considered in authored order only after its section's Essential tier is complete and only while that section remains in Learning because it lacks sufficient accuracy or representative experience. Partial progress does not move a module earlier in the Learning module sequence; only full completion removes it from future prescription.
  _Avoid_: Required graduation gate, started-module priority, automatically prescribed optional module

- **Benchmark set** — A published, accessible, staff-authored Question set prescribed by ID for a controlled section-level performance observation. It is drawn only from the standalone Student Set library, never from the component sets of any Mock, and launches through the Set exam experience so answer feedback remains unavailable until completion. Selection strictly matches section and requested partial/full dose, then uses closest numeric authored pace (slower on a tie), unattempted before attempted, and least-recently attempted. Student-facing copy always reports the selected Set's actual pace rather than an unmet target pace. A 21-day plan avoids repeats until the eligible library is exhausted, then labels the least-recently attempted eligible Set as a repeat; zero eligible Sets produces an explicit content gap, never fake Benchmark Practice.
  _Avoid_: Dynamically filtered Practice, Mock component set, relabelled timing

- **Benchmark mock** — A published, accessible Mock prescribed by ID for a controlled whole-exam performance observation. The Study plan prefers unattempted Mocks, then the least-recently attempted labelled repeat when the library is exhausted, and never substitutes dynamically assembled Practice for a missing Mock.
  _Avoid_: Generic Mocks-page task, filtered Practice, unbound mock recommendation

- **Representative score evidence pool** — The combined feedback-withheld 1.0× Set and Mock evidence used to estimate one UCAT section's current score. Every completed real Set still informs preparation and readiness, but slower Sets do not directly determine the 1.0× score estimate. Eligible attempts are pooled with natural marks-available and recency weighting; a section estimate appears only after the pool reaches at least half a section-equivalent and its union of categories is sufficiently broad. Small complementary Sets can therefore combine, while repeated narrow evidence cannot masquerade as whole-section ability. Mocks are inherently broad, and no manual per-Set standardisation flag is part of the model.
  _Avoid_: Per-attempt half-section gate, `score_evidence_standardised`, narrow-set whole-section estimate, slower-set score projection

- **Preparation sandbox** — The canonical development-only `/study-plan/preview` testing surface for inspecting the real preparation and selection seams with either deterministic synthetic personas or the real development content catalog. It shows selected content identifiers, rejections, fallbacks, metadata mismatches, and fulfilment gaps without writing Student data; seeded local-Supabase end-to-end tests separately verify actual start, resume, and completion. Its availability uses the same development-environment guard as other previews rather than an Adminstaff identity that cannot enter UCAT Web; the former sandbox route redirects here in development. Catalog gaps drive deliberate content authoring rather than synthetic green results or indiscriminate remote seeding.
  _Avoid_: Production feature, Student-data editor, presentation-only Study plan preview

- **Study feedback progression** — The Study plan's normal movement from learning and short-loop practice with feedback after each stem, through longer mini practice, into full-section benchmarks and finally mocks. Longer feedback intervals are prescribed only as familiarity grows. This is an adaptive progression rather than a compulsory sequence: credible historical or out-of-plan attempt evidence may place an experienced student directly into a later stage, and learning is prescribed only where evidence indicates it is useful.
  _Avoid_: Fixed course sequence, mocks from day one, mandatory Learn completion

- **Full-section benchmark** — A completed section-length UCAT set or equivalent exam-like section attempt whose feedback is received after the uninterrupted attempt. It provides stronger section readiness evidence than short-loop practice. Before the first prescribed mock, the Study plan normally requires at least one Full-section benchmark in every section and adaptively repeats a section benchmark after targeted remediation when the earlier result reveals fundamental gaps.
  _Avoid_: Any question set, mini-set, mandatory fixed benchmark count

- **Mock readiness** — The Study plan's evidence-based judgement that a student is sufficiently familiar with all sections to benefit from a full UCAT mock. It is normally established through Full-section benchmarks across every section, but a credible completed mock or other equivalent historical evidence may satisfy that requirement without forcing the student through learning and short-loop practice. Test proximity may override incomplete readiness when a mock has become the most useful available baseline.
  _Avoid_: Minimum accuracy gate, mandatory lesson sequence, weekday preference alone

- **Learning module study-plan priority** — Tutor-managed classification controlling whether a learning module lesson is considered by the Study plan: Essential, Recommended, Optional, or Excluded. Within Section learning, incomplete Essential lessons remain strongly prioritised in authored order while their section remains in Learning and cannot disappear merely because their dated task was missed; demonstrated readiness or exam proximity may still advance the section without universal module completion. Recommended section lessons follow only after that section's Essential tier. Within each eligible General learning lesson placement, Essential lessons likewise precede Recommended lessons in authored order within each tier; Optional and Excluded lessons are not automatically prescribed.
  _Avoid_: Hard-coded module list, catalog order as importance, inferred priority from title

- **Learning module journey placement** — The authored point in UCAT preparation at which a lesson belongs: Section learning, Orientation, Later Learning, or Pre-Exam. Placement is independent of Study-plan priority and informs both the Study plan and Next-step guidance.
  _Avoid_: Lesson priority, global section sequence

- **General learning lesson** — A deliberately sectionless Learning module lesson with Orientation, Later Learning, or Pre-Exam journey placement. Its completion is independent of each cognitive section's Learning graduation; an unclassified sectionless lesson is not automatically a General learning lesson.
  _Avoid_: Unassigned section lesson, fourth cognitive section

- **Orientation lesson** — A General learning lesson introducing UCAT preparation before a beginner's section learning and benchmarks are scheduled. Its position guides the Student's preparation without restricting access to later activities or requiring completion before the Student may proceed.
  _Avoid_: Mandatory onboarding, prerequisite access gate

- **Later Learning lesson** — A General learning lesson intended for the point when every cognitive section is nearing the end of its Essential instruction or has genuinely graduated from Learning. Once relevant, an unfinished lesson remains useful in later preparation phases without delaying section graduation.

- **Pre-Exam lesson** — A General learning lesson preparing a Student for the transition into Exam phase, shortly before that phase begins 60 days before the test or provisional planning date. It is distinct from a lesson first introduced in the final days before the test.

- **Learning module practice associations** — Optional many-to-many links from a learning module lesson to the existing Question stem categories and Question tags that it teaches. Categories represent broad question formats; tags represent finer skills, methods, or traps. Separate category and tag junctions preserve those meanings and allow hierarchy-aware matching at section, parent, or descendant level; no separate Study plan taxonomy is created.
  _Avoid_: Study-plan tags, category arrays, polymorphic taxonomy link

- **Estimated lesson duration** — An automatically calculated planning estimate derived from a learning module lesson's current blocks. Text uses reading-time estimation; video uses stored provider duration when available and a fallback otherwise; question and stem blocks use question volume and section timing; skill-trainer blocks use their configured time limit; file blocks add no duration. It is recalculated when lesson content changes and is used for scheduling rather than presented as a completion guarantee.
  _Avoid_: Tutor-entered required duration, fixed time per lesson, exact completion time

- **Score projection settings** — The admin-web settings for score projection assumptions, such as evidence weighting, recency, minimum evidence threshold, effective-practice pace, and trajectory curve constants.
  _Avoid_: UCAT model config, study planner settings

- **UCAT scoring authority** — The shared scoring package used to convert UCAT raw performance into scaled section scores. Score projection consumes scaled scores from this authority and should not define its own raw-to-scaled conversion.
  _Avoid_: Projection-local scoring formula, duplicate score conversion

- **UCAT plan choice** — Step 3 of signup onboarding: subscribe to a paid tier or explicitly continue on UCAT Free. Shown as plan cards and billing interval selector only (not the full `/subscribe` marketing page). Free proceeds immediately; paid routes through Stripe checkout and returns to signup onboarding on success (`/signup/complete?checkout=success`). Checkout abandoned mid-flow resumes the plan choice on next login.
  _Avoid_: UCAT onboarding choice (former name), signup tier selection, onboarding modal

- **In-person UCAT access** — An add-on entitlement for tutor-led UCAT class workflows (e.g. assigned sessions and session content). Independent of UCAT Free, UCAT Unlimited, and UCAT Pro — a student may hold any combination (e.g. in-person + Free, in-person + Pro).
  _Avoid_: Class subscription, in-person tier

- **Manual online access override** — An admin-granted setting on a student that overrides their Stripe-derived online tier. Values: **Default** (follow Stripe), **Force Free** (UCAT Free even if subscribed), **Force Unlimited** (UCAT Unlimited without a subscription), **Force Pro** (paid UCAT Pro entitlements including human-support, without a subscription). Independent of in-person access. No legacy subscriber migration is required — UCAT paid subscriptions are greenfield.
  _Avoid_: Manual grant, comp access

- **UCAT Free quota** — A limit on how much of a specific online product area a UCAT Free student may use within a configured time period. Each area has its own quota and period; quotas do not share a pool. Areas: Learn (learning modules), Practice (questions on submitted practice stems), Sets (set attempts started), Mocks (mock attempts started), Skill trainer (attempts started). A quota of zero disables that area for UCAT Free students.
  _Avoid_: Usage limit, rate limit

- **Quota consumption** — When a UCAT Free quota unit is counted. Practice: each new unique question counts when it first becomes the student's current visible question in the engine; selection, loading, and prefetch do not count, and resuming or revisiting the same question within the quota period does not count again. Learn: each never-before-viewed lesson first opened during the quota period counts; reopening a started or complete lesson does not count again in any future period. Sets, mocks, and skill trainer attempts: when the attempt is started, including attempts later discarded or expired. Consumption timing is independent per area.
  _Avoid_: Usage event, quota hit

- **Quota exhaustion** — What happens when a UCAT Free student reaches an area's limit. Practice: fixed practice may start only within the remaining new unique question allowance for the quota period; if the selected batch is larger, the student may confirm a reduced batch capped at that remaining allowance. Unlimited practice lets the student finish all questions on the currently delivered stem, including answers and feedback, then blocks fetching the next stem once the allowance is exhausted. Sets, mocks, learn, and skill trainer: allow the current in-progress attempt to finish; block starting the next one.
  _Avoid_: Rate limit exceeded, quota reached

- **Reduced fixed practice** — A fixed practice session started from the student's chosen filters but capped to the remaining UCAT Free practice allowance for new unique questions in the current quota period. The student confirms the reduced size; Altitutor keeps whole stems and may return fewer questions than the remaining allowance rather than exceed it. Altitutor does not present a stem-by-stem removal list.
  _Avoid_: Truncated practice, partial practice set

- **Delivered practice stem** — A question stem that Altitutor has already presented to the student inside a practice session. In unlimited practice, the student may finish all questions on a delivered practice stem even if their UCAT Free practice allowance becomes exhausted before the stem is complete.

- **Prefetched practice stem** — A one-stem lookahead fetched while the student works on the current unlimited-practice stem, but not yet presented or delivered. It does not reserve UCAT Free quota entitlement and is excluded from resume, completion, and review until the student advances into it.
  _Avoid_: Delivered stem, queued practice set
  _Avoid_: Current stem (ambiguous without session context), loaded stem

- **UCAT Free quota period** — The rolling window for a UCAT Free quota. Configured independently per area (day, week, or month) in admin settings. Boundaries use the student's timezone: calendar day, ISO week (Monday start), or calendar month.
  _Avoid_: Billing period, reset interval

- **Quota usage card** — A reusable student-facing component showing UCAT Free quota usage per area (e.g. "12 / 20 questions today") and an upsell action to UCAT Unlimited. Shown on each online product area's entry point and on the subscription settings page.
  _Avoid_: Usage widget, limit banner

- **App-scoped notification** — A durable inbox item addressed to exactly one student or staff member and owned by one Altitutor application surface. UCAT notifications appear only in the UCAT app even when the same student also uses the student portal.
- **UCAT exam attempt expiry notification** — A normal-priority, dismissible `ucat_web` inbox item created once per attempt when an untimed persistent attempt expires after seven inactive days. Its attempt-specific dedupe key prevents repeated expiry sweeps from creating duplicates; it has no navigation action because expired attempts are audit-only.
  _Avoid_: Announcement, activity event, toast

- **Notification resolution** — The underlying condition represented by an actionable notification is no longer active, independently of whether the recipient read it. For example, a failed-payment notification is resolved when that invoice is paid.
  _Avoid_: Read notification, dismissed notification

- **Subscribe page** — The authenticated pricing page at `/subscribe` where students compare UCAT Free, UCAT Unlimited, and UCAT Pro. A selector shows only billing intervals currently available for checkout and sets the cadence for both paid tiers; yearly is unavailable at launch. Unauthenticated visitors are redirected to signup first. UCAT Free is the implicit default tier — the Free card is informational (lists quotas) and shows "Current plan" for Free students; it is not a separate signup action.
  _Avoid_: Pricing page, plans page

- **Per-week marketing price** — The headline price on paid plan cards, always shown per week (e.g. `$20/wk`), with a secondary line for the actual bill amount for the selected interval (e.g. `Billed at $1,040/yr`). Converted from the configured period price using day-accurate ratios — not shortcuts such as "four weeks per month". Weekly: as configured; monthly: period price × 7÷30; yearly: period price × 7÷365. Penalty (undiscounted) and practice-day ideal prices use the same conversion; ideal uses the practice-day ideal price for the selected interval. Currency displays as `$` for students in an Australian timezone and `A$` otherwise.
  _Avoid_: Weekly equivalent, normalized price

- **UCAT plan price** — Admin-configured list price for one paid tier at one billing interval (Unlimited or Pro × weekly, monthly, or yearly), including the linked Stripe price ID. UCAT Free has no plan prices. Two Stripe products (Unlimited, Pro); each interval is a separate price on the same product. Fortnight billing is not offered.
  _Avoid_: Stripe price, marketing tier

- **Quota limit modal** — The in-context upsell shown when a UCAT Free student hits an area's quota or tries to start a disabled area (quota of zero). Replaces the former all-or-nothing "Unlock online UCAT access" gate. Message is area-specific; primary action leads to subscribe to UCAT Unlimited.
  _Avoid_: Paywall, access gate

- **Practice quota reached dialog** — The active-practice dialog shown when an unlimited practice session cannot fetch another stem because the student's UCAT Free practice allowance is exhausted. The student may upgrade and return to the same active practice session, or finish the session and review the completed practice attempt.
  _Avoid_: Go back dialog, generic quota modal

- **Quota enforcement** — UCAT Free limits are normally applied when a student performs a quota-consuming action. Practice also has entry and continuation checkpoints: an exhausted student cannot enter an active practice session unless they have already delivered practice work to finish, fixed practice is capped before start, and unlimited practice is checked before fetching the next stem. UCAT Unlimited, UCAT Pro, and admin-granted unlimited overrides are exempt.
  _Avoid_: Route gate, middleware check

- **Online access tier** — A student's current online entitlement: `free`, `unlimited`, or `pro`. Derived in order: admin override (if not Default), then an active subscription or failed-billing recovery (`past_due`), otherwise UCAT Free. `pro` implies all UCAT Unlimited entitlements plus UCAT Pro human-support entitlements. `unpaid`, `canceled`, and `incomplete_expired` do not grant paid access. Independent of in-person access.
  _Avoid_: Plan, subscription tier, marketing tier name

- **Failed-billing recovery** — The temporary Stripe-controlled period after a recurring UCAT payment fails. The subscription is `past_due`; paid access and practice-day discount earning continue while Stripe retries, and the student receives a persistent recovery action plus app/Stripe communications. Stripe owns retry timing; Altitutor does not run a second cancellation clock. At launch, configure a maximum five-day recovery window with approximately three Smart Retries, ending in subscription cancellation.
  _Avoid_: Immediate lockout, Altitutor grace-period job

- **Failed-billing termination** — Exhaustion of Stripe's recovery attempts, represented by `canceled` (preferred Stripe configuration) or `unpaid` (defensive fallback). Paid access ends, the student moves to UCAT Free without losing their account, practice history, or results, pending practice-day discounts are forfeited, and one terminal in-app notice plus email is sent.
  _Avoid_: Account lockout, account cancellation

- **UCAT Pro human-support entitlements** — The tutor-led benefits included in paid UCAT Pro only: one online training workshop per month, on-demand help from tutors, and one 1-1 performance review per month. Referral gifts grant UCAT Unlimited and never include these entitlements. In-product fulfillment (booking, metering) is out of scope until a later release; paid Pro is distinguished in access tier only.
  _Avoid_: Coaching add-on, premium support

- **Plan availability** — A paid tier or billing interval is offered on the subscribe page only when admin has configured the corresponding Stripe product and plan price. Unconfigured tiers show a student-facing "Coming soon" state instead of checkout. UCAT Free is always available.
  _Avoid_: Plan disabled, tier locked

- **Accountability Pricing** — The customer-facing proposition in which consistent UCAT practice earns reductions from the standard subscription price through practice-day discounts.
  _Avoid_: Penalty pricing, penalty fee

- **Practice-day discount** — A paid-tier billing perk: answer the globally configured minimum questions in a calendar day (student timezone) to earn a fixed discount amount off the student's bill. The discount amount and earning cap are configured per billing interval (weekly / monthly / yearly), shared across UCAT Unlimited and UCAT Pro — tier affects only the standard bill, not the discount rules. Each qualifying day earns that interval's configured amount, up to the practice-day discount cap. UCAT Free practice does not contribute. A free referral-gift invoice does not consume or erase earned practice-day discounts; they carry to the next payable renewal.
  _Avoid_: Daily discount, practice credit

- **Practice-day discount cap** — The maximum number of practice-day discounts a student can earn in one Stripe billing period (`current_period_start` through `current_period_end`) for their current billing interval. Configured per billing interval; admin may set any value from 1 up to that interval's canonical period day count (7 for weekly, 30 for monthly, 365 for yearly). Once the cap is reached, further qualifying practice days in that period earn no additional discount until the next period. A student may earn at most one practice-day discount per calendar day (student timezone), regardless of how many qualifying sessions they complete that day.
  _Avoid_: Max credits, discount limit

- **Practice-day ideal price** — The lowest marketing price shown for a paid plan at a given billing interval, assuming the student earns the practice-day discount on every day allowed by the cap: `base plan price − (discount per qualifying day × practice-day discount cap)`. Displayed per week on plan cards using the same day-accurate conversion as other marketing prices.
  _Avoid_: Best price, floor price

- **Practice-day qualification threshold** — The minimum number of questions with an answer actually submitted in one calendar day (student timezone) required to earn a practice-day discount. Unanswered, merely viewed, and timed-out questions do not count; one global setting applies to all billing intervals and paid tiers, and UCAT Free answers do not count.
  _Avoid_: Daily minimum, questions per day

- **Practice-day discount grant** — The moment a qualifying day is recorded: a fixed discount amount (from the config at grant time) is written as a credit and applied as a pending Stripe invoice item on the student's subscription. Grants are immutable — admin config changes affect only future grants, not credits already earned in the current or prior periods.
  _Avoid_: Discount credit, practice reward

- **Practice-day discount progress** — A student-facing count of how many practice-day discounts they have earned in the current Stripe billing period versus the practice-day discount cap for their billing interval (e.g. `8 / 20`). Shown on the subscription management page. Pending invoice items from prior periods are not re-counted toward the current period's cap.
  _Avoid_: Discount tracker, credits earned

- **Practice-day discount forfeiture** — When a paid UCAT subscription ends (cancel completes or payment failure terminates access), any unused practice-day discount credits that have not yet been applied to an invoice are voided. A student who later resubscribes — on any interval — starts with no banked credits from the prior subscription. While a subscription remains active — including during a cancel-at-period-end window — the student may still earn practice-day discounts and those credits apply to that subscription's remaining invoices; forfeiture applies only to what is still pending when access actually ends.
  _Avoid_: Credit expiry, lose discounts

- **UCAT referral** — Immutable attribution of one UCAT student to one existing student through the existing student's referral link. A referred student may have only one referrer and one acquisition gift; using the same Stripe customer or card fingerprint rejects the gift acceptance as a self-referral.
  _Avoid_: Affiliate, ambassador sale

- **Referral gift** — A seven-day offer from one student to another for the recipient's first week or month of UCAT Unlimited at no charge. The gift is always UCAT Unlimited, never UCAT Pro; its access duration is snapshotted from the referrer's status and billing interval when the referral is captured.
  _Avoid_: Free trial, Pro gift, free bill

- **Pending referral gift** — A referral gift that has not been accepted, rejected, or expired. It remains as a persistent actionable notification for seven days and cannot be dismissed; reading the notification does not resolve it.
  _Avoid_: Leaving gift pending, unread gift, dismissible offer

- **Referral gift acceptance** — The recipient applies a pending referral gift and confirms checkout to start a UCAT Unlimited subscription, with the gifted first week or month free. The gift duration is independent of the selected renewal interval, and the saved payment method is charged after that period unless cancelled. Acceptance requires a distinct Stripe customer and payment method from the referrer; the gift replaces the standard trial offer.
  _Avoid_: Start trial, redeem Pro gift, automatic acceptance

- **Referral gift rejection** — The recipient explicitly declines a pending referral gift. Rejection is final and resolves its notification; the recipient receives one UCAT Free quota reset, and a Free referrer also receives one quota reset.
  _Avoid_: Dismiss gift, ignore gift, save for later

- **Earned referral gift** — A week or month of UCAT Unlimited earned by a UCAT Free referrer after the recipient accepts their referral gift. It remains available until the referrer explicitly starts it through checkout and is distinct from a paid referrer's billing reward.
  _Avoid_: Pro gift, trial, automatic upgrade

- **Paid referrer billing reward** — One queued entitlement earned when a recipient accepts a paid student's referral gift. It makes the referrer's next subscription renewal free on their existing tier; it is a billing reward and not a gift of UCAT Pro.
  _Avoid_: Pro gift, referral cash, referral credit

- **Billing interval lock** — A student's billing interval (weekly / monthly / yearly) is chosen at first paid checkout and cannot be changed afterward. Interval is not a plan-change dimension — only tier (UCAT Unlimited ↔ UCAT Pro) may change on an existing subscription. Prevents practice-day discount credits earned under one interval's economics from being applied after switching to a shorter interval.
  _Avoid_: Billing cadence change, switch to monthly

- **Checkout availability** — Whether a specific paid tier and billing interval combination is intentionally offered for new checkout (for example, UCAT Unlimited monthly). Independent of its base price and Stripe Price configuration; an interval is offered when at least one tier at that interval has checkout availability and complete payment configuration.
  _Avoid_: Feature flag, enabled price, configured plan

- **UCAT subscription plan change** — A change to a paid student's tier between UCAT Unlimited and UCAT Pro on the **same billing interval**. A student may have at most one active UCAT subscription at a time. The stored plan always reflects what the student has actually paid for. Billing interval changes are not permitted — see billing interval lock. Moving between UCAT Free and a paid tier is subscribe or cancel, not an in-place plan change.
  _Avoid_: Plan switch, change plan

- **Immediate subscription upgrade** — A tier increase from UCAT Unlimited to UCAT Pro on the same billing interval. New entitlements take effect immediately. The student pays a one-time prorated charge for the tier price difference over the remaining days in the current billing period; the next renewal bills at the full Pro price. No credit is applied for unused time on Unlimited — only the forward-looking differential is charged. Practice-day discount rules are unchanged (shared across tiers); practice-day discount progress continues in the same billing period.
  _Avoid_: Scheduled upgrade, free upgrade

- **Scheduled subscription downgrade** — A tier decrease from UCAT Pro to UCAT Unlimited on the same billing interval. The student may request it at any time; Pro entitlements and billing continue until the end of the current billing cycle, then Unlimited takes effect. No proration or partial refunds.
  _Avoid_: Immediate downgrade, prorated refund

## Admin activity and automation

- **Lifecycle event** — An immutable record that a business-significant transition occurred, named for the domain outcome and linked to every directly affected core entity. It records when Altitutor learned about the transition separately from when the transition took effect; it is not a reconstruction of arbitrary table changes or a complete audit log.
  _Avoid_: Row-change event, database audit entry, event-sourced state

- **Activity feed** — The chronological projection of Lifecycle events directly linked to one core admin entity. A Parent Activity feed contains Parent forms and Parent–Student link changes but does not inherit the histories of currently linked Students.
  _Avoid_: Change log, Parent Student roll-up, table history

- **Event automation trigger** — An automation trigger that matches an exact Lifecycle event name and may apply conditions to its stable event or live entity context. A relative-time trigger remains a separate scheduled trigger anchored to a Session start and is not represented as a Lifecycle event.
  _Avoid_: Row trigger, changed-column automation, scheduled event

- **Saved view**: A named preset of a screen's layout, answer/metadata filters, grouping, ordering and visible properties. Applying a view replaces those display settings; draft edits do not affect the screen until saved. Existing filter-only presets remain readable with that screen's defaults. Personal and shared scope follow the existing saved-preset permissions.

- **Business record deletion** — An AdminStaff action that hides a main operational record from normal directories and new activity while retaining its identity, relationships and history. Live services or work must be resolved first; restoration does not reclaim released contacts or reactivate access or services. Student deletion retains its separately defined recovery rules, and configuration deletion remains separate.

- **Deleted entities directory** — The Settings directory of retained deleted business records, identified by entity type and name. Eligible operational records can be explicitly restored; financial and learning-content records retain their own recovery rules.

## UCAT billing across stores

- **UCAT billing provider** — The service that collects payment and manages renewal, cancellation and refunds for a UCAT subscription. Website subscriptions use Stripe; iOS In-App Purchase subscriptions use Apple. A subscription remains managed by its original provider even when the Student uses another client.
- **Shared Unlimited access** — The same Unlimited learning benefits available to a Student across web and native clients through a valid UCAT entitlement. Billing promotions can differ by provider without changing learning access. An expired entitlement does not cancel another valid entitlement.
- **Apple purchase account binding** — The durable association of an Apple UCAT subscription with one Altitutor Student. Restoring a purchase on another device restores that Student's purchase; changing the signed-in Altitutor account does not transfer it.
