'use strict';
const { TERMS, months } = require('./community');
const { createHash } = require('node:crypto');
const label = 'Cerney Selects nonprofit partnership';
const terms =
    'I authorize 12 automatic monthly payments of $250 USD ($3,000 total) beginning after card setup. The partnership ends after one year without automatic renewal.';
function stripeBilling(stripe, price, live, goodInvoice) {
    const assert = (condition) => {
        if (!condition) throw new Error('Nonprofit billing needs review');
    };
    async function validatePrice() {
        const p = await stripe.prices.retrieve(price);
        assert(
            p.active &&
                (!live ||
                    (p.metadata?.program === TERMS &&
                        p.tax_behavior === 'inclusive' &&
                        p.metadata.installments === '12' &&
                        p.metadata.end_behavior === 'cancel')) &&
                p.livemode === live &&
                p.unit_amount === 25000 &&
                p.currency === 'usd' &&
                p.recurring?.interval === 'month' &&
                p.recurring.interval_count === 1 &&
                p.recurring.usage_type === 'licensed' &&
                p.billing_scheme === 'per_unit' &&
                !p.transform_quantity,
        );
    }
    async function invite(x) {
        await validatePrice();
        const metadata = { program: TERMS, application: x.id, month: x.month };
        const customer = await stripe.customers.create(
            { email: x.email, name: x.name, metadata },
            { idempotencyKey: 'cs-org-' + x.id + '-' + x.revision },
        );
        const session = await stripe.checkout.sessions.create(
            {
                mode: 'setup',
                // Only accept reusable cards for the 12 off-session installments.
                allowed_payment_method_types: ['card'],
                customer: customer.id,
                currency: 'usd',
                integration_identifier:
                    'cerney_nonprofit_' +
                    Array.from(createHash('sha256').update(x.id).digest().subarray(0, 8), (b) =>
                        String.fromCharCode(97 + (b % 26)),
                    ).join(''),
                metadata,
                client_reference_id: x.id,
                setup_intent_data: { metadata, description: label },
                custom_text: {
                    submit: {
                        message:
                            label +
                            ' • Spotlight ' +
                            new Date(x.month + '-01T00:00:00Z').toLocaleDateString('en-US', {
                                timeZone: 'UTC',
                                month: 'long',
                                year: 'numeric',
                            }) +
                            '. ' +
                            terms +
                            ' For billing questions contact cerneymedia@gmail.com.',
                    },
                },
                success_url: 'https://cerneyselects.com/?setup=received#nonprofits',
                cancel_url: 'https://cerneyselects.com/#nonprofits',
            },
            { idempotencyKey: 'cs-setup-' + x.id + '-' + x.revision },
        );
        assert(
            session.livemode === live &&
                session.customer === customer.id &&
                session.url?.startsWith('https://checkout.stripe.com/'),
        );
        return session;
    }
    async function check(x, now) {
        if (x.status === 'waiting') {
            const c = await stripe.checkout.sessions.retrieve(x.session, { expand: ['setup_intent'] });
            assert(
                c.livemode === live &&
                    c.mode === 'setup' &&
                    c.client_reference_id === x.id &&
                    c.customer === x.customer &&
                    c.metadata.application === x.id &&
                    c.metadata.program === TERMS &&
                    c.metadata.month === x.month,
            );
            if (c.status === 'expired') return { status: 'approved', session: null, customer: null, url: null };
            if (c.status !== 'complete') return null;
            const si = c.setup_intent;
            assert(si.status === 'succeeded' && si.customer === c.customer && c.customer && si.payment_method);
            // Beyond Stripe's idempotency window recover the original schedule,
            // never create a second charge after a lost response.
            const schedules = await stripe.subscriptionSchedules.list({ customer: c.customer, limit: 5 });
            let schedule = schedules.data.find((s) => s.metadata?.application === x.id);
            if (!schedule) {
                // A signed setup can be retried but never applied to a different month or customer.
                if (!months(now).includes(x.month) || now - c.created * 1000 >= 48 * 3600000)
                    return { status: 'review', url: null, paidUntil: 0 };
                assert(!schedules.data.length && !schedules.has_more);
                await validatePrice();
                const metadata = { program: TERMS, application: x.id, month: x.month };
                schedule = await stripe.subscriptionSchedules.create(
                    {
                        customer: c.customer,
                        start_date: 'now',
                        end_behavior: 'cancel',
                        metadata,
                        phases: [
                            {
                                items: [{ price, quantity: 1 }],
                                duration: { interval: 'month', interval_count: 12 },
                                collection_method: 'charge_automatically',
                                default_payment_method: si.payment_method,
                                metadata,
                            },
                        ],
                    },
                    { idempotencyKey: 'cs-annual-' + x.id },
                );
            }
            assert(
                schedule.livemode === live &&
                    schedule.end_behavior === 'cancel' &&
                    schedule.phases.length === 1 &&
                    schedule.customer === c.customer &&
                    schedule.metadata.program === TERMS &&
                    schedule.metadata.month === x.month,
            );
            return {
                status: 'scheduled',
                schedule: schedule.id,
                customer: c.customer,
                url: null,
                termEnd: schedule.phases[0].end_date * 1000,
            };
        }
        const schedule = await stripe.subscriptionSchedules.retrieve(x.schedule, {
            expand: ['subscription.latest_invoice'],
        });
        assert(
            schedule.livemode === live &&
                schedule.customer === x.customer &&
                schedule.metadata.application === x.id &&
                schedule.metadata.program === TERMS &&
                schedule.metadata.month === x.month &&
                schedule.end_behavior === 'cancel' &&
                schedule.phases.length === 1,
        );
        if (schedule.status === 'canceled') return { status: 'canceled', paidUntil: 0 };
        if (schedule.status === 'completed') {
            // A failed installment must not be mistaken for a fully paid year.
            const invoices = await stripe.invoices.list({ customer: x.customer, limit: 100 });
            const periods = new Set();
            for (const invoice of invoices.data) {
                const line = invoice.lines?.data.find(
                    (l) =>
                        l.pricing?.price_details?.price === price &&
                        l.period.start >= schedule.phases[0].start_date &&
                        l.period.start < schedule.phases[0].end_date,
                );
                if (
                    line &&
                    invoice.lines?.data.length === 1 &&
                    !invoice.lines.has_more &&
                    (await goodInvoice(invoice, x.customer, 25000))
                )
                    periods.add(line.period.start);
            }
            const paidInstallments = periods.size;
            return {
                status: paidInstallments === 12 && !invoices.has_more ? 'completed' : 'review',
                paidInstallments,
                paidUntil: 0,
            };
        }
        if (schedule.status === 'released') return { status: 'review', paidUntil: 0 };
        const s = schedule.subscription;
        if (!s || schedule.status !== 'active') return { status: 'unpaid', paidUntil: 0 };
        const item = s.items.data[0],
            invoice = s.latest_invoice;
        assert(
            s.customer === x.customer &&
                s.items.data.length === 1 &&
                item.price.id === price &&
                item.quantity === 1,
        );
        const paid =
            s.status === 'active' &&
            !s.pause_collection &&
            invoice?.lines?.data?.length === 1 &&
            !invoice.lines.has_more &&
            invoice?.lines?.data.some(
                (l) =>
                    l.pricing?.price_details?.price === price &&
                    l.period.start === item.current_period_start &&
                    l.period.end === item.current_period_end,
            ) &&
            (await goodInvoice(invoice, x.customer, 25000));
        const status = paid ? 'active' : invoice?.status === 'draft' ? 'scheduled' : 'unpaid';
        const paidUntil = paid ? Math.min(item.current_period_end * 1000, x.termEnd) : 0;
        if (x.status === status && x.paidUntil === paidUntil) return null;
        return { status, paidUntil };
    }
    return { invite, check, validatePrice };
}
module.exports = { stripeBilling };
