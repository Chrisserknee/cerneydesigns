'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { service, months, TERMS, bucketStore } = require('../functions-selects/community');
const { stripeBilling } = require('../functions-selects/community-billing');
const start = Date.parse('2026-12-16T20:00:00Z');
const application = {
    action: 'apply',
    agree: true,
    kind: 'nonprofit',
    name: 'Sample',
    email: 'private@example.org',
    summary: 'A local partnership',
    website: 'https://example.org',
    requestedMonth: '2027-01',
};
function demo(overrides = {}) {
    const rows = [];
    const store = {
        read: async () => structuredClone(rows),
        write: async (fn) => {
            const draft = structuredClone(rows),
                out = fn(draft);
            rows.splice(0, rows.length, ...draft);
            return out;
        },
    };
    let now = start;
    const instance = service({ store, clock: () => now, ...overrides });
    return {
        rows,
        ...instance,
        now: (t) => (now = t),
        read: () => instance.handle({ action: 'read' }),
        act: (action, b = {}, i = 0) =>
            instance.handle({ action, id: rows[i]?.id, revision: rows[i]?.revision, ...b }),
    };
}
test('private, validated applications cannot set status, prices, or media', async () => {
    const d = demo();
    for (const patch of [
        { agree: false },
        { website: 'javascript:void(0)' },
        { donate: 'http://bad.example' },
        { name: '' },
        { fax: 'spam' },
        { requestedMonth: '2028-01' },
        { summary: 'a'.repeat(341) },
    ])
        await assert.rejects(d.handle({ ...application, ...patch }));
    await d.handle({ ...application, status: 'active', price: 1, video: 'fake', month: '2027-01' });
    const x = d.rows[0];
    assert.equal(x.status, 'pending');
    assert.equal(x.terms, TERMS);
    assert.equal(x.requestedMonth, '2027-01');
    assert(!x.video && !x.month && !x.price);
    await assert.rejects(d.act('checkout'));
    assert.deepEqual((await d.read()).partners, []);
    assert(!JSON.stringify(await d.read()).includes('private'));
    await assert.rejects(d.handle(application));
});
test('pending requests can overlap, approved reservations cannot', async () => {
    const d = demo();
    await d.handle(application);
    await d.handle({ ...application, name: 'B' });
    const month = application.requestedMonth;
    await d.act('approve', { month });
    await assert.rejects(d.act('approve', { month }, 1), { status: 409 });
    await assert.rejects(d.act('decline', { revision: 0 }), { status: 409 });
    await assert.rejects(d.handle({ ...application, name: 'C' }), { status: 409 });
    assert(!(await d.read()).available.includes(month));
    await d.act('decline');
    assert((await d.read()).available.includes(month));
    await d.act('approve', { month }, 1);
    assert.equal((await d.read()).partners.length, 0);
});
test('generation conflict rechecks the winning reservation', async () => {
    let version = '1',
        rows = [{ id: 'a', kind: 'nonprofit', revision: 0, status: 'pending' }];
    const store = bucketStore({
        file: () => ({
            getMetadata: async () => [{ generation: version }],
            download: async () => [Buffer.from(JSON.stringify(rows))],
            save: async (_, opts) => {
                assert.equal(opts.preconditionOpts.ifGenerationMatch, '1');
                version = '2';
                rows.push({ id: 'b', kind: 'nonprofit', status: 'approved', month: '2027-01' });
                throw Object.assign(Error(), { code: 412 });
            },
        }),
    });
    await assert.rejects(
        service({ store, clock: () => start }).handle({
            id: 'a',
            revision: 0,
            action: 'approve',
            month: '2027-01',
        }),
        { status: 409 },
    );
});
test('event approval is independent, private fields excluded, expiration in California', async () => {
    const d = demo();
    const event = { ...application, kind: 'event', date: '2026-12-17', time: '19:30', place: 'Salinas' };
    for (const patch of [{ time: '26:00' }, { date: '2027-02-29' }, { date: '2026-12-12' }])
        await assert.rejects(d.handle({ ...event, ...patch }));
    await d.handle(event);
    assert.equal((await d.read()).events.length, 0);
    await d.act('approve');
    assert.equal((await d.read()).events[0].place, 'Salinas');
    assert(!JSON.stringify(await d.read()).includes('private'));
    await d.act('visibility', { hidden: true });
    assert.equal((await d.read()).events.length, 0);
    await d.act('visibility', { hidden: false });
    d.now(Date.parse('2026-12-18T07:59:00Z'));
    assert.equal((await d.read()).events.length, 1);
    d.now(Date.parse('2026-12-18T08:00:00Z'));
    assert.equal((await d.read()).events.length, 0);
    assert.equal(months(Date.parse('2027-01-01T07:59Z'))[0], '2026-12');
});
test('verified money gates visibility, hides expired payment, renewal invite fires once', async () => {
    let patch = null,
        sent = 0;
    const d = demo({
        billing: { invite: async () => ({ id: 'cs', url: 'secret', customer: 'cus' }), check: async () => patch },
        inviteRenewal: async () => sent++,
    });
    await d.handle(application);
    await d.act('approve', { month: '2027-01' });
    await d.act('checkout');
    assert.equal(d.rows[0].url, 'secret');
    await assert.rejects(d.act('checkout'));
    await assert.rejects(d.act('decline'));
    await d.reconcile();
    assert.equal((await d.read()).partners.length, 0);
    patch = { status: 'active', paidUntil: start + 1000, termEnd: start + 2000 };
    await d.reconcile();
    await d.act('media', { video: 'https://video.example/watch', photo: 'https://example.org/p.jpg' });
    const published = await d.read();
    assert.equal(published.partners[0].video, 'https://video.example/watch');
    assert(!JSON.stringify(published).match(/secret|private|cus"/));
    d.now(start + 1500);
    assert.equal((await d.read()).partners.length, 0);
    patch = { status: 'unpaid', paidUntil: 0 };
    await d.reconcile();
    assert.equal(sent, 0);
    patch = { status: 'completed', paidInstallments: 12 };
    await d.reconcile();
    await d.reconcile();
    assert.equal(sent, 1);
    assert.equal((await d.read()).partners.length, 0);
});
function fakeStripe() {
    const x = { id: 'app', month: '2027-01', status: 'waiting', session: 'cs', customer: 'cus', revision: 2 };
    const metadata = { application: x.id, month: x.month, program: TERMS };
    const price = {
        active: true,
        livemode: false,
        currency: 'usd',
        unit_amount: 25000,
        billing_scheme: 'per_unit',
        recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
    };
    const session = {
        id: 'cs',
        livemode: false,
        customer: 'cus',
        mode: 'setup',
        client_reference_id: x.id,
        status: 'complete',
        created: start / 1000,
        metadata,
        setup_intent: { status: 'succeeded', customer: 'cus', payment_method: 'pm' },
        url: 'https://checkout.stripe.com/test',
    };
    const begin = start / 1000;
    const invoices = Array.from({ length: 12 }, (_, i) => ({
        paid: true,
        lines: {
            data: [
                {
                    pricing: { price_details: { price: 'price' } },
                    period: { start: begin + i * 2592000, end: begin + (i + 1) * 2592000 },
                },
            ],
        },
    }));
    const schedule = {
        livemode: false,
        customer: 'cus',
        metadata,
        id: 'sched',
        status: 'active',
        end_behavior: 'cancel',
        phases: [{ start_date: begin, end_date: begin + 31536000 }],
        subscription: {
            customer: 'cus',
            status: 'active',
            latest_invoice: invoices[0],
            items: {
                data: [
                    {
                        price: { id: 'price' },
                        quantity: 1,
                        current_period_start: begin,
                        current_period_end: begin + 2592000,
                    },
                ],
            },
        },
    };
    const calls = [];
    const stripe = {
        prices: { retrieve: async () => price },
        customers: { create: async () => ({ id: 'cus' }) },
        checkout: {
            sessions: {
                create: async (b) => {
                    calls.push(b);
                    return session;
                },
                retrieve: async () => session,
            },
        },
        subscriptionSchedules: {
            list: async () => ({ data: [] }),
            create: async (b) => {
                calls.push(b);
                return schedule;
            },
            retrieve: async () => schedule,
        },
        invoices: { list: async () => ({ data: invoices, has_more: false }) },
    };
    return {
        billing: stripeBilling(stripe, 'price', false, async (i) => i.paid),
        x,
        price,
        session,
        schedule,
        invoices,
        calls,
        stripe,
    };
}
test('dedicated price, card setup, 12 monthly installments and end behavior', async () => {
    const { billing, x, price, calls, session, stripe, schedule } = fakeStripe();
    price.unit_amount = 10000;
    await assert.rejects(billing.invite(x));
    price.unit_amount = 25000;
    await billing.invite(x);
    assert.equal(calls[0].mode, 'setup');
    assert.match(calls[0].custom_text.submit.message, /3,000/);
    session.status = 'expired';
    assert.equal((await billing.check(x, start)).status, 'approved');
    session.status = 'complete';
    const next = await billing.check(x, start);
    assert.equal(next.status, 'scheduled');
    assert.equal(calls[1].end_behavior, 'cancel');
    assert.deepEqual(calls[1].phases[0].duration, { interval: 'month', interval_count: 12 });
    assert.deepEqual(calls[1].phases[0].items, [{ price: 'price', quantity: 1 }]);
    stripe.subscriptionSchedules.list = async () => ({ data: [schedule] });
    await billing.check(x, start + 5000);
    assert.equal(calls.length, 2);
    session.customer = 'other';
    await assert.rejects(billing.check(x, start));
});
test('unpaid or wrong periods stay offline and incomplete years go to review', async () => {
    const { billing, x, schedule, invoices } = fakeStripe();
    Object.assign(x, await billing.check(x, start));
    assert.equal((await billing.check(x, start)).status, 'active');
    invoices[0].paid = false;
    assert.equal((await billing.check(x, start)).status, 'unpaid');
    schedule.status = 'completed';
    assert.equal((await billing.check(x, start)).status, 'review');
    invoices[0].paid = true;
    assert.equal((await billing.check(x, start)).paidInstallments, 12);
    schedule.status = 'canceled';
    assert.equal((await billing.check(x, start)).status, 'canceled');
});
test('disabled by default, owner authorization and same-origin required', async () => {
    const handler = require('../api/_lib/community-handler');
    const req = {
        method: 'POST',
        headers: {
            origin: 'https://cerneyselects.com',
            host: 'cerneyselects.com',
            'content-type': 'application/json',
        },
        body: { action: 'list' },
    };
    const res = {
        setHeader() {},
        status(n) {
            this.code = n;
            return this;
        },
        json() {},
    };
    process.env.VERCEL_ENV = 'production';
    delete process.env.SELECTS_COMMUNITY;
    await handler(req, res);
    assert.equal(res.code, 404);
    process.env.SELECTS_COMMUNITY = 'true';
    for (const action of ['list', 'approve', 'checkout', 'visibility', 'sync', 'media', 'decline']) {
        req.body.action = action;
        await handler(req, res);
        assert.equal(res.code, 401);
    }
    req.body.action = 'apply';
    req.headers.origin = 'https://other.example';
    await handler(req, res);
    assert.equal(res.code, 403);
});

test('hidden event disappears from spotlight while other details remain public', async () => {
    const d = demo({
        billing: {
            invite: async () => ({ id: 'cs' }),
            check: async () => ({ status: 'active', paidUntil: start + 5000, termEnd: start + 6000 }),
        },
    });
    await d.handle(application);
    await d.handle({
        ...application,
        kind: 'event',
        name: 'Open house',
        date: '2026-12-20',
        time: '09:00',
        place: 'Salinas',
    });
    const eventId = d.rows[1].id;
    await assert.rejects(d.act('media', { eventId }));
    await d.act('approve', {}, 1);
    await d.act('media', { eventId });
    await d.act('approve', { month: application.requestedMonth });
    await d.act('checkout');
    await d.reconcile();
    assert.equal((await d.read()).partners[0].event.name, 'Open house');
    await d.act('visibility', { hidden: true }, 1);
    assert.equal((await d.read()).partners[0].event, undefined);
});
test('late current-month payment invitations are blocked before a card can be collected', async () => {
    const d = demo();
    await d.handle({ ...application, requestedMonth: '2026-12' });
    await d.act('approve', { month: '2026-12' });
    d.now(Date.parse('2026-12-31T15:00:00Z'));
    await assert.rejects(d.act('checkout'), { status: 409 });
});

test('only a reviewed event photo is exposed and the owner can remove it', async () => {
    const d = demo();
    const photo = 'https://example.org/event.jpg';
    await d.handle({ ...application, kind: 'event', date: '2026-12-20', time: '09:00', place: 'Seaside', photo });
    await d.act('approve');
    assert.equal((await d.read()).events[0].photo, undefined);
    await assert.rejects(d.act('media', { photo: 'javascript:alert(1)' }));
    await d.act('media', { photo });
    assert.equal((await d.read()).events[0].photo, photo);
    await d.act('media', { photo: '' });
    assert.equal((await d.read()).events[0].photo, '');
});

## Community Events

The [string lights photograph by Blake Wisz](https://unsplash.com/photos/a0Kow0P_Mq4) provides the events header and fallback art. The public event form does not accept arbitrary images. Add a rights-cleared HTTPS photo under Event photo in review. Upcoming dates sort automatically with the first event in the lead card. Calendar downloads contain the submitted Pacific start time. No end time is inferred. The cookie competition and other examples live only in the private preview.
