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
const { EVENT_TERMS, cutoff, flyerStore, eventBilling } = require('../functions-selects/event-promotion');
const eventApp = {
    ...application,
    kind: 'event',
    date: '2026-12-20',
    postDate: '2026-12-18',
    terms: EVENT_TERMS,
    time: '19:30',
    place: 'Salinas',
    flyer: 'image',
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
    const instance = service({
        store,
        clock: () => now,
        flyers: {
            async save() {},
            async remove() {},
            async read() {
                return 'image';
            },
        },
        eventBilling: {
            invite: async () => ({
                customer: 'cus',
                id: 'cs',
                url: 'https://checkout.stripe.com/example',
            }),
            check: async (x) =>
                x.paid
                    ? null
                    : {
                          status: 'active',
                          url: null,
                          paid: true,
                      },
        },
        ...overrides,
    });
    return {
        rows,
        ...instance,
        now: (t) => (now = t),
        read: () =>
            instance.handle({
                action: 'read',
            }),
        act: (action, b = {}, i = 0) =>
            instance.handle({
                action,
                id: rows[i]?.id,
                revision: rows[i]?.revision,
                ...b,
            }),
    };
}
test('private, validated applications cannot set status, prices, or media', async () => {
    const d = demo();
    for (const patch of [
        {
            agree: false,
        },
        {
            website: 'javascript:void(0)',
        },
        {
            donate: 'http://bad.example',
        },
        {
            name: '',
        },
        {
            fax: 'spam',
        },
        {
            summary: 'a'.repeat(341),
        },
    ])
        await assert.rejects(
            d.handle({
                ...application,
                ...patch,
            }),
        );
    await d.handle({
        ...application,
        status: 'active',
        price: 1,
        video: 'fake',
        month: '2027-01',
    });
    const x = d.rows[0];
    assert.equal(x.status, 'pending');
    assert.equal(x.terms, TERMS);
    assert.equal(x.requestedMonth, undefined);
    assert(!x.video && !x.month && !x.price);
    await assert.rejects(d.act('checkout'));
    assert.deepEqual((await d.read()).partners, []);
    assert(!JSON.stringify(await d.read()).includes('private'));
    await assert.rejects(d.handle(application));
});
test('pending requests can overlap, approved reservations cannot', async () => {
    const d = demo();
    await d.handle(application);
    await d.handle({
        ...application,
        name: 'B',
    });
    const month = application.requestedMonth;
    await d.act('approve', {
        month,
    });
    await assert.rejects(
        d.act(
            'approve',
            {
                month,
            },
            1,
        ),
        {
            status: 409,
        },
    );
    await assert.rejects(
        d.act('decline', {
            revision: 0,
        }),
        {
            status: 409,
        },
    );
    await d.handle({
        ...application,
        name: 'C',
    });
    assert.equal((await d.read()).available, undefined);
    await d.act('decline');
    assert.equal((await d.read()).accepting, true);
    await d.act(
        'approve',
        {
            month,
        },
        1,
    );
    assert.equal((await d.read()).partners.length, 0);
});
test('generation conflict rechecks the winning reservation', async () => {
    let version = '1',
        rows = [
            {
                id: 'a',
                kind: 'nonprofit',
                revision: 0,
                status: 'pending',
            },
        ];
    const store = bucketStore({
        file: () => ({
            getMetadata: async () => [
                {
                    generation: version,
                },
            ],
            download: async () => [Buffer.from(JSON.stringify(rows))],
            save: async (_, opts) => {
                assert.equal(opts.preconditionOpts.ifGenerationMatch, '1');
                version = '2';
                rows.push({
                    id: 'b',
                    kind: 'nonprofit',
                    status: 'approved',
                    month: '2027-01',
                });
                throw Object.assign(Error(), {
                    code: 412,
                });
            },
        }),
    });
    await assert.rejects(
        service({
            store,
            clock: () => start,
        }).handle({
            id: 'a',
            revision: 0,
            action: 'approve',
            month: '2027-01',
        }),
        {
            status: 409,
        },
    );
});
test('event approval is independent, private fields excluded, expiration in California', async () => {
    const d = demo();
    const event = {
        ...eventApp,
        date: '2026-12-18',
        postDate: '2026-12-17',
    };
    for (const patch of [
        {
            time: '26:00',
        },
        {
            date: '2027-02-29',
        },
        {
            date: '2026-12-12',
        },
    ])
        await assert.rejects(
            d.handle({
                ...event,
                ...patch,
            }),
        );
    await d.handle(event);
    assert.equal((await d.read()).events.length, 0);
    await d.act('approve');
    assert.equal((await d.read()).events.length, 0);
    await d.act('checkout');
    assert.equal((await d.read()).events.length, 0);
    await d.reconcile();
    assert.equal((await d.read()).events[0].place, 'Salinas');
    assert(!JSON.stringify(await d.read()).includes('private'));
    await d.act('visibility', {
        hidden: true,
    });
    assert.equal((await d.read()).events.length, 0);
    await d.act('visibility', {
        hidden: false,
    });
    d.now(Date.parse('2026-12-19T07:59:00Z'));
    assert.equal((await d.read()).events.length, 1);
    d.now(Date.parse('2026-12-19T08:00:00Z'));
    assert.equal((await d.read()).events.length, 0);
    assert.equal(months(Date.parse('2027-01-01T07:59Z'))[0], '2026-12');
});
test('verified money gates visibility, hides expired payment, renewal invite fires once', async () => {
    let patch = null,
        sent = 0;
    const d = demo({
        billing: {
            invite: async () => ({
                id: 'cs',
                url: 'secret',
                customer: 'cus',
            }),
            check: async () => patch,
        },
        inviteRenewal: async () => sent++,
    });
    await d.handle(application);
    await d.act('approve', {
        month: '2027-01',
    });
    await d.act('checkout');
    assert.equal(d.rows[0].url, 'secret');
    await assert.rejects(d.act('checkout'));
    await assert.rejects(d.act('decline'));
    await d.reconcile();
    assert.equal((await d.read()).partners.length, 0);
    patch = {
        status: 'active',
        paidUntil: start + 1000,
        termEnd: start + 2000,
    };
    await d.reconcile();
    await d.act('media', {
        video: 'https://video.example/watch',
        photo: 'https://example.org/p.jpg',
    });
    const published = await d.read();
    assert.equal(published.partners[0].video, 'https://video.example/watch');
    assert(!JSON.stringify(published).match(/secret|private|cus"/));
    d.now(start + 1500);
    assert.equal((await d.read()).partners.length, 0);
    patch = {
        status: 'unpaid',
        paidUntil: 0,
    };
    await d.reconcile();
    assert.equal(sent, 0);
    patch = {
        status: 'completed',
        paidInstallments: 12,
    };
    await d.reconcile();
    await d.reconcile();
    assert.equal(sent, 1);
    assert.equal((await d.read()).partners.length, 0);
});
function fakeStripe() {
    const x = {
        id: 'app',
        month: '2027-01',
        status: 'waiting',
        session: 'cs',
        customer: 'cus',
        revision: 2,
    };
    const metadata = {
        application: x.id,
        month: x.month,
        program: TERMS,
    };
    const price = {
        active: true,
        livemode: false,
        currency: 'usd',
        unit_amount: 25000,
        billing_scheme: 'per_unit',
        recurring: {
            interval: 'month',
            interval_count: 1,
            usage_type: 'licensed',
        },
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
        setup_intent: {
            status: 'succeeded',
            customer: 'cus',
            payment_method: 'pm',
        },
        url: 'https://checkout.stripe.com/test',
    };
    const begin = start / 1000;
    const invoices = Array.from(
        {
            length: 12,
        },
        (_, i) => ({
            paid: true,
            lines: {
                data: [
                    {
                        pricing: {
                            price_details: {
                                price: 'price',
                            },
                        },
                        period: {
                            start: begin + i * 2592000,
                            end: begin + (i + 1) * 2592000,
                        },
                    },
                ],
            },
        }),
    );
    const schedule = {
        livemode: false,
        customer: 'cus',
        metadata,
        id: 'sched',
        status: 'active',
        end_behavior: 'cancel',
        phases: [
            {
                start_date: begin,
                end_date: begin + 31536000,
            },
        ],
        subscription: {
            customer: 'cus',
            status: 'active',
            latest_invoice: invoices[0],
            items: {
                data: [
                    {
                        price: {
                            id: 'price',
                        },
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
        prices: {
            retrieve: async () => price,
        },
        customers: {
            create: async () => ({
                id: 'cus',
            }),
        },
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
            list: async () => ({
                data: [],
            }),
            create: async (b) => {
                calls.push(b);
                return schedule;
            },
            retrieve: async () => schedule,
        },
        invoices: {
            list: async () => ({
                data: invoices,
                has_more: false,
            }),
        },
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
    assert.deepEqual(calls[0].allowed_payment_method_types, ['card']);
    assert.match(calls[0].custom_text.submit.message, /3,000/);
    session.status = 'expired';
    assert.equal((await billing.check(x, start)).status, 'approved');
    session.status = 'complete';
    const next = await billing.check(x, start);
    assert.equal(next.status, 'scheduled');
    assert.equal(calls[1].end_behavior, 'cancel');
    assert.deepEqual(calls[1].phases[0].duration, {
        interval: 'month',
        interval_count: 12,
    });
    assert.deepEqual(calls[1].phases[0].items, [
        {
            price: 'price',
            quantity: 1,
        },
    ]);
    stripe.subscriptionSchedules.list = async () => ({
        data: [schedule],
    });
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
        body: {
            action: 'list',
        },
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
            invite: async () => ({
                id: 'cs',
            }),
            check: async () => ({
                status: 'active',
                paidUntil: start + 5000,
                termEnd: start + 6000,
            }),
        },
    });
    await d.handle(application);
    await d.handle({
        ...eventApp,
        kind: 'event',
        name: 'Open house',
        date: '2026-12-20',
        time: '09:00',
        place: 'Salinas',
    });
    const eventId = d.rows[1].id;
    await assert.rejects(
        d.act('media', {
            eventId,
        }),
    );
    await d.act('approve', {}, 1);
    await assert.rejects(
        d.act('media', {
            eventId,
        }),
    );
    await d.act('checkout', {}, 1);
    await d.reconcile();
    await d.act('media', {
        eventId,
    });
    await d.act('approve', {
        month: application.requestedMonth,
    });
    await d.act('checkout');
    await d.reconcile();
    assert.equal((await d.read()).partners[0].event.name, 'Open house');
    await d.act(
        'visibility',
        {
            hidden: true,
        },
        1,
    );
    assert.equal((await d.read()).partners[0].event, undefined);
});
test('late current-month payment invitations are blocked before a card can be collected', async () => {
    const d = demo();
    await d.handle({
        ...application,
        requestedMonth: '2026-12',
    });
    await d.act('approve', {
        month: '2026-12',
    });
    d.now(Date.parse('2026-12-31T15:00:00Z'));
    await assert.rejects(d.act('checkout'), {
        status: 409,
    });
});

test('flyer is private until payment and restricted when hidden', async () => {
    const d = demo();
    await d.handle({
        ...eventApp,
        status: 'active',
        paid: true,
        photo: 'https://example.org/fake.jpg',
    });
    await assert.rejects(d.act('flyer'));
    assert.equal(
        (
            await d.act('flyer', {
                owner: true,
            })
        ).public,
        false,
    );
    await d.act('approve', {
        summary: 'Updated copy',
    });
    assert.equal(d.rows[0].originalSummary, eventApp.summary);
    await d.act('checkout');
    await d.act('stripe-event', {
        customer: 'wrong',
    });
    assert.equal((await d.read()).events.length, 0);
    await d.act('stripe-event', {
        customer: 'cus',
    });
    assert.equal((await d.act('flyer')).public, true);
    const [ev] = (await d.read()).events;
    assert.equal(ev.summary, 'Updated copy');
    assert.equal(ev.sponsored, true);
    assert.equal(ev.photo, '/api/spotlight?handler=community&flyer=' + d.rows[0].id);
    await d.act('edit', {
        summary: 'Final copy',
    });
    assert.equal((await d.read()).events[0].summary, 'Final copy');
    await d.act('visibility', {
        hidden: true,
    });
    await assert.rejects(d.act('flyer'));
});
test('requires new terms, artwork and a future Pacific post date strictly before event', async () => {
    for (const patch of [
        {
            terms: '',
        },
        {
            flyer: '',
        },
        {
            postDate: '2026-12-16',
        },
        {
            postDate: '2026-12-20',
        },
        {
            postDate: '2026-12-21',
        },
        {
            postDate: '2027-02-29',
        },
        {
            postDate: '',
        },
    ])
        await assert.rejects(
            demo().handle({
                ...eventApp,
                ...patch,
            }),
        );
    assert.equal(cutoff('2026-12-18'), Date.parse('2026-12-18T08:00Z'));
    assert.equal(cutoff('2027-06-30'), Date.parse('2027-06-30T07:00Z'));
    const d = demo();
    await d.handle(eventApp);
    await assert.rejects(d.act('checkout'));
    await d.act('approve');
    d.now(cutoff(eventApp.postDate));
    await assert.rejects(d.act('checkout'));
});
test('event notification and post reminders are once only; declined flyers are removed', async () => {
    const messages = [];
    const d = demo({
        remind: async (x, due) => messages.push(due),
    });
    await d.handle(eventApp);
    await d.act('approve');
    await d.act('checkout');
    await d.reconcile();
    await d.reconcile();
    assert.deepEqual(messages, [false]);
    d.now(cutoff(eventApp.postDate));
    await d.reconcile();
    await d.reconcile();
    assert.deepEqual(messages, [false, true]);
    await d.act('posted');
    await assert.rejects(d.act('posted'));
    let removed;
    const e = demo({
        flyers: {
            save: async () => {},
            remove: async (id) => (removed = id),
        },
    });
    await e.handle(eventApp);
    await e.act('decline');
    assert.equal(removed, e.rows[0].id);
});
test('flyer storage rejects invalid uploads and strips metadata', async () => {
    const sharp = require('../functions-selects/node_modules/sharp');
    const jpg = await sharp({
        create: {
            width: 600,
            height: 800,
            channels: 3,
            background: 'white',
        },
    })
        .jpeg()
        .withMetadata()
        .toBuffer();
    let data;
    const store = flyerStore({
        file: () => ({
            save: async (bytes) => (data = bytes),
            download: async () => [data],
        }),
    });
    await assert.rejects(store.save('id', '/9j/garbage'));
    await store.save('id', jpg.toString('base64'));
    const meta = await sharp(Buffer.from(await store.read('id'), 'base64')).metadata();
    assert.equal(meta.width, 600);
    assert.equal(meta.exif, undefined);
});
test('event checkout is a one-time $250 charge and rechecks payment, identity and refunds', async () => {
    const x = {
        ...eventApp,
        id: 'id',
        reviewed: start,
        issuingSince: start,
        customer: 'cus',
        session: 'cs',
        revision: 3,
    };
    let request;
    const sess = {
        id: 'cs',
        mode: 'payment',
        customer: 'cus',
        client_reference_id: 'id',
        livemode: false,
        url: 'https://checkout.stripe.com/x',
        currency: 'usd',
        amount_total: 25000,
        status: 'open',
    };
    const stripe = {
        customers: {
            create: async () => ({
                id: 'cus',
            }),
        },
        checkout: {
            sessions: {
                create: async (b) => {
                    request = b;
                    return sess;
                },
                retrieve: async () => sess,
            },
        },
    };
    const adapter = eventBilling(stripe, false, async (pi) => pi === 'good');
    await adapter.invite(x);
    assert.equal(request.mode, 'payment');
    assert.match(request.custom_text.submit.message, /one sponsored Instagram feed post/);
    assert.equal(request.line_items[0].price_data.unit_amount, 25000);
    assert(!request.line_items[0].price_data.recurring);
    sess.metadata = request.metadata;
    assert.equal(await adapter.check(x, start), null);
    sess.status = 'complete';
    sess.payment_status = 'paid';
    sess.payment_intent = 'good';
    assert.equal((await adapter.check(x, start)).paid, true);
    sess.payment_intent = 'refunded';
    assert.equal((await adapter.check(x, start)).status, 'review');
    sess.status = 'expired';
    assert.equal((await adapter.check(x, start)).status, 'approved');
    sess.customer = 'wrong';
    await assert.rejects(adapter.check(x, start));
});
test('empty at launch, owner-only assignment, and a separate checkout switch', async () => {
    const d = demo({
        billing: {
            invite: async () => assert.fail('no checkout'),
        },
        allowCheckout: false,
    });
    const request = {
        ...application,
        requestedMonth: undefined,
        month: '2027-06',
    };
    await d.handle(request);
    assert(!d.rows[0].month && !d.rows[0].requestedMonth);
    await assert.rejects(d.act('approve'), {
        status: 400,
    });
    const queue = await d.handle({
        action: 'list',
    });
    assert.equal(queue.months.length, 12);
    assert.equal(queue.billingReady, false);
    for (let i = 0; i < 12; i++) {
        if (i)
            await d.handle({
                ...request,
                name: 'Org ' + i,
                email: 'org' + i + '@example.org',
            });
        await d.act(
            'approve',
            {
                month: queue.months[i],
            },
            i,
        );
    }
    await assert.rejects(d.act('checkout'), {
        status: 409,
    });
    const page = await d.read();
    assert.equal(page.accepting, false);
    assert.deepEqual(page.partners, []);
    assert.deepEqual(page.events, []);
    await assert.rejects(
        d.handle({
            ...request,
            name: 'Overflow',
        }),
        {
            status: 409,
        },
    );
    await d.act('decline');
    assert.equal((await d.read()).accepting, true);
});

test('concurrent checkout is locked, retries reuse the same application revision', async () => {
    const attempts = [];
    const d = demo({
        billing: {
            invite: async (x) => {
                attempts.push(x.revision);
                if (attempts.length === 1) throw Error('timeout');
                return {
                    id: 'cs_1',
                    customer: 'cus_1',
                    url: 'https://checkout.stripe.com/test',
                };
            },
        },
    });
    await d.handle(application);
    await d.act('approve', {
        month: '2027-01',
    });
    const results = await Promise.allSettled([d.act('checkout'), d.act('checkout')]);
    assert(results.every((x) => x.status === 'rejected'));
    assert.equal(attempts.length, 1);
    await assert.rejects(
        d.act('approve', {
            month: '2027-02',
        }),
    );
    await assert.rejects(d.act('decline'));
    await d.act('checkout');
    assert.equal(attempts[0], attempts[1]);
    assert.equal(d.rows[0].status, 'waiting');
});

test('verified webhook prompts refresh only for the right customer and cannot grant access by itself', async () => {
    let checks = 0;
    const d = demo({
        billing: {
            invite: async () => ({
                id: 'cs',
                customer: 'cus',
                url: 'https://checkout.stripe.com/test',
            }),
            check: async () => {
                checks++;
                return null;
            },
        },
    });
    await d.handle(application);
    await d.act('approve', {
        month: '2027-02',
    });
    await d.act('checkout');
    await d.act('stripe-event', {
        customer: 'wrong',
    });
    assert.equal(checks, 0);
    await d.act('stripe-event', {
        customer: 'cus',
        status: 'active',
    });
    assert.equal(checks, 1);
    assert.deepEqual((await d.read()).partners, []);
});

test('Stripe signature check runs before community routing, signed invoice metadata is resolved', async () => {
    const { createHandler } = require('../api/spotlight-webhook');
    const prior = process.env.SELECTS_COMMUNITY;
    process.env.SELECTS_COMMUNITY = 'true';
    try {
        const calls = [];
        const metadata = {
            program: TERMS,
            application: 'app',
        };
        const handler = createHandler({
            getConfig: () => ({
                live: true,
                secret: 'test',
                webhookSecret: 'test',
            }),
            makeStripe: () => ({
                webhooks: {
                    constructEvent: (raw, sig) => {
                        if (sig !== 'ok') throw Error('signature');
                        return {
                            livemode: true,
                            type: 'invoice.paid',
                            data: {
                                object: {
                                    customer: 'cus',
                                    parent: {
                                        subscription_details: {
                                            metadata,
                                        },
                                    },
                                },
                            },
                        };
                    },
                },
            }),
            moderate: async (...args) => calls.push(args),
        });
        const res = {
            setHeader() {},
            status(code) {
                this.code = code;
                return this;
            },
            json() {},
        };
        const req = {
            method: 'POST',
            body: Buffer.from('{}'),
            headers: {},
        };
        await handler(req, res);
        assert.equal(res.code, 400);
        assert.deepEqual(calls, []);
        req.headers['stripe-signature'] = 'ok';
        await handler(req, res);
        assert.equal(res.code, 200);
        assert.deepEqual(calls, [
            [
                'community',
                {
                    action: 'stripe-event',
                    id: 'app',
                    customer: 'cus',
                },
            ],
        ]);
    } finally {
        if (prior === undefined) delete process.env.SELECTS_COMMUNITY;
        else process.env.SELECTS_COMMUNITY = prior;
    }
});
