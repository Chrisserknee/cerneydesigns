# Cerney Selects community program

The public forms are on Cerney Selects. Keep local fixtures outside this repository. Local testing does not require production registrations, listings, emails or billing changes.

## December 17 production release

- Use https://cerneyselects.com/#nonprofits and https://cerneyselects.com/#events for applications. Both opened empty. The business directory is the default. Keep SELECTS_COMMUNITY enabled in Vercel production and in the Cerney Selects Firebase configuration.
- The owner queue controls month reservations and private card setup. SELECTS_NONPROFIT_CHECKOUT in Firebase controls creation of new links. Turning it off does not end schedules or invalidate existing setup links. Keep the existing Cerney Selects price and email settings when deploying. Deploy the moderation API and syncSelectsCommunity selectively to avoid changing the tracker.
- Verified the live form layouts, validation, access checks, private signed gateway and dedicated Stripe price. Tested a real hosted card setup in the Stripe sandbox. The sandbox used an inline monthly price because its key could not create a permanent catalog entry. Its first invoice was finalized for testing. Verified visibility only after payment, duplicate status checks, cancellation and removal. See December 16 for the full-year clock test.
- For the first real partner, check the review notification, private link, card setup, scheduled end date, first invoice and visibility. Live checkout and email delivery were not tested with a real applicant. No test partners or events were published.

## Operating the program

- Open /#nonprofits to apply without choosing a date. Open /#events to propose an event. Leave the directory at / as the default.
- Sign in at /admin/spotlight/ and choose Review nonprofits and events. The owner also receives a review notification. Check the organization, the representative's authority, direct donation destination, photo rights and website. Identify sponsored content and keep news decisions separate.
- Leave requests pending until ready. Assign one month per partner on the rolling Pacific calendar. Confirm it with the organization before sending a link. The month is locked on approval. Declining an unbilled application releases it.
- Create a private Stripe link and share it directly with the approved contact. This is a manual step. Do not share the review page or a screenshot of it. Card setup authorizes the schedule. Publication waits for a verified first payment. Check payment can refresh an individual record between scheduled runs.
- Add an HTTPS photo, video link and an approved upcoming event in Spotlight media. The site uses the coastal illustration until a photo is supplied. Each event is reviewed separately and expires after its local date. Hiding a listing does not change its billing.
- The schedule starts after card setup and ends after one year. Review late or failed collections in Stripe. Only a completed schedule with 12 verified installments triggers a renewal invitation. A review status requires manual investigation. Never create a second schedule to fix an existing one.
- The public data excludes applicant email, checkout URLs, review history and Stripe identifiers. No donations are processed by Cerney Selects.

## Checks before enabling

1. Run the spotlight tests and the functions-spotlight gateway and member tests. Run node scripts/prepare-selects-functions.cjs before loading the production functions package. Verify the signed gateway, administrator sign-in and private Storage object permissions in a controlled environment.
2. Validate the billing adapter against a Stripe sandbox with a dedicated $250 USD monthly price. Exercise successful setup, authentication, first invoice, failed renewal, recovery, refund, expiration and the completed year. Verify one invitation and no thirteenth installment. Use a test mailbox and test credentials only. Live identifiers must stay out of sandbox tests.
3. Confirm partner terms for early termination, refunds and handling missed payments with the owner. Check the existing billing portal configuration for scheduled subscriptions. Verify the cancellation process before sharing a link.
4. Leave SELECTS_NONPROFIT_CHECKOUT=false until the billing checks pass. Configure a separate live SELECTS_NONPROFIT_PRICE_ID in Firebase, confirm the restricted Stripe key has access to prices, customers, setup sessions, subscription schedules, invoice payments, charges and refunds. Verify Resend and CERNEYSELECTS_EMAIL_ENABLED. Test a staff-controlled notification before launch.
5. Release the shared gateway and syncSelectsCommunity job with the Cerney Selects functions. Enable SELECTS_COMMUNITY in Firebase and then set SELECTS_COMMUNITY=true in Vercel production only when approved. Smoke-test the directory, owner authorization, application flow and both community pages. Never deploy the loopback QA harness.
6. Enable SELECTS_NONPROFIT_CHECKOUT in Firebase only when private links are ready. Monitor the 30-minute reconciliation job. To take the public program offline disable the Vercel flag. Keep the Firebase job running for existing customers. Turning off the UI or job does not cancel Stripe billing.

## Photography

The nonprofit header uses [Point Lobos by Y S](https://unsplash.com/photos/6Q0BZKxbW3w) under the [Unsplash License](https://unsplash.com/license). The animal rescue, food pantry, reading, gardening and beach cleanup examples are private preview fixtures only. The production calendar uses approved partner photos or the coastal illustration. A video control appears only when a video URL is supplied.

## Community Events

The [string lights photograph by Blake Wisz](https://unsplash.com/photos/a0Kow0P_Mq4) provides the events header and fallback art. Each event requires an organizer-supplied flyer, description and pre-event Instagram date. Review the artwork, rights and date. Edit the copy as needed before approval. Generate a private one-time $250 Checkout link and send it to the approved contact. Only a verified payment enables publication. The owner receives a scheduling notice and a reminder when the post is due. Post the supplied flyer manually once on the Instagram feed with a paid disclosure and mark the post complete in the queue. No TikTok or flyer production is included. Upcoming dates sort automatically with the first event in the lead card. Calendar downloads contain the submitted Pacific start time. No end time is inferred. The cookie competition and other examples live only in the private preview.

## December 16 release checks

- The owner assigns the spotlight month in review. Applications can remain pending without one. The public page shows only reviewed, active, paid nonprofit partners, with no placeholders for future months. Events require separate approval.
- The live catalog has a dedicated $250 USD monthly nonprofit price. The billing adapter checked it using the production service key. The private link action remains off by default. Do not use the catalog price alone for a new subscription. The approved checkout flow creates the fixed 12-month schedule.
- The Stripe sandbox accepted a hosted setup session and the expiration check. The sandbox key cannot create a reusable catalog price or directly create SetupIntents. Separate test-clock checks used an attached test payment method, a simulated completed session and an inline $250 monthly price. Both runs paid 12 invoices totaling $3,000, ended and passed the paid-year check. The last run used stripe-community 23.3.0.
- A real hosted setup through successful Stripe authorization and signed delivery to the deployed gateway still needs verification before enabling links. The sandbox did not send a renewal email. Automated tests exercise an idempotent renewal notification callback.
- Firebase dry-run packaging succeeded with the original seven Cerney Selects settings retained. The private release branch has no production website deployment. Keep SELECTS_NONPROFIT_CHECKOUT false for a submissions-only release. Never deploy the preview server or its test data.
