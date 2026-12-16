# Cerney Selects community program

Private build. No production registrations, listings, emails or billing changes are needed for local testing. Keep the local fixtures outside this repository.

## Operating the program

- Open /#nonprofits to request a month on the rolling 12-month Pacific calendar. Open /#events to propose an event. Leave the directory at / as the default.
- Sign in at /admin/spotlight/ and choose Review nonprofits and events. The owner also receives a review notification. Check the organization, the representative's authority, direct donation destination, photo rights and website. Identify sponsored content and keep news decisions separate.
- Pending requests may overlap. Approve one month per partner. If changing a requested month, confirm the alternative with the organization before sending a link. The month is locked on approval. Declining an unbilled application releases it.
- Create a private Stripe link and share it directly with the approved contact. This is a manual step. Do not share the review page or a screenshot of it. Card setup authorizes the schedule. Publication waits for a verified first payment. Check payment can refresh an individual record between scheduled runs.
- Add an HTTPS photo, video link and an approved upcoming event in Spotlight media. The site uses the coastal illustration until a photo is supplied. Events are unbilled, reviewed separately and disappear after their local date. Hiding a listing does not change its billing.
- The schedule starts after card setup and ends after one year. Review late or failed collections in Stripe. Only a completed schedule with 12 verified installments triggers a renewal invitation. A review status requires manual investigation. Never create a second schedule to fix an existing one.
- The public data excludes applicant email, checkout URLs, review history and Stripe identifiers. No donations are processed by Cerney Selects.

## Checks before enabling

1. Run the spotlight tests and the functions-spotlight gateway and member tests. Run node scripts/prepare-selects-functions.cjs before loading the production functions package. Verify the signed gateway, administrator sign-in and private Storage object permissions in a controlled environment.
2. Validate the billing adapter against a Stripe sandbox with a dedicated $250 USD monthly price. Exercise successful setup, authentication, first invoice, failed renewal, recovery, refund, expiration and the completed year. Verify one invitation and no thirteenth installment. Use a test mailbox and test credentials only. Live identifiers must stay out of sandbox tests.
3. Confirm partner terms for early termination, refunds and handling missed payments with the owner. Check the existing billing portal configuration for scheduled subscriptions. Verify the cancellation process before sharing a link.
4. Configure a separate live SELECTS_NONPROFIT_PRICE_ID in Firebase, confirm the restricted Stripe key has access to prices, customers, setup sessions, subscription schedules, invoice payments, charges and refunds. Verify Resend and CERNEYSELECTS_EMAIL_ENABLED. Test a staff-controlled notification before launch.
5. Release the shared gateway and syncSelectsCommunity job with the Cerney Selects functions. Enable SELECTS_COMMUNITY in Firebase and then set SELECTS_COMMUNITY=true in Vercel production only when approved. Smoke-test the directory, owner authorization, application flow and both community pages. Never deploy the loopback QA harness.
6. Monitor the 30-minute reconciliation job. To take the public program offline disable the Vercel flag. Keep the Firebase job running for existing customers. Turning off the UI or job does not cancel Stripe billing.

## Photography

The nonprofit header uses [Point Lobos by Y S](https://unsplash.com/photos/6Q0BZKxbW3w) under the [Unsplash License](https://unsplash.com/license). The animal rescue, food pantry, reading, gardening and beach cleanup examples are private preview fixtures only. The production calendar uses approved partner photos or the coastal illustration. A video control appears only when a video URL is supplied.
