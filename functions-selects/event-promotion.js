'use strict';
const { createHash } = require('node:crypto');
const EVENT_TERMS = 'event-instagram-250-v1';
const pacific = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Los_Angeles',
});
const day = (ts) => pacific.format(ts);
function validDate(d) {
    return (
        typeof d === 'string' &&
        /^\d{4}-\d\d-\d\d$/.test(d) &&
        Number.isFinite(Date.parse(d)) &&
        new Date(d).toISOString().slice(0, 10) === d
    );
}
function validPost(d, event, now) {
    return validDate(d) && d > day(now) && d < event;
}
// Midnight Pacific at the start of the promised post day, including DST transitions.
function cutoff(d) {
    const early = Date.parse(d + 'T07:00:00Z');
    return day(early) === d ? early : early + 3600000;
}
function visible(x, now) {
    return (
        x.kind === 'event' &&
        x.status === 'active' &&
        x.reviewed &&
        !x.hidden &&
        x.date >= day(now) &&
        x.terms === EVENT_TERMS &&
        x.paid === true
    );
}
function flyerStore(bucket) {
    const file = (id) => bucket.file('_spotlight/v1/live/community/flyers/' + id + '.jpg');
    return {
        async save(id, raw) {
            let bytes;
            try {
                if (typeof raw !== 'string' || raw.length > 2200000 || !raw.startsWith('/9j/')) throw Error();
                const image = require('sharp')(Buffer.from(raw, 'base64'), {
                    limitInputPixels: 6000000,
                    failOn: 'error',
                });
                const info = await image.metadata();
                if (info.format !== 'jpeg' || info.width < 300 || info.height < 300) throw Error();
                bytes = await image
                    .rotate()
                    .resize({
                        width: 2048,
                        height: 2048,
                        fit: 'inside',
                        withoutEnlargement: true,
                    })
                    .jpeg({
                        quality: 91,
                        mozjpeg: true,
                    })
                    .toBuffer();
                if (bytes.length > 2200000) throw Error();
            } catch {
                throw Object.assign(Error(), {
                    status: 400,
                    publicMessage:
                        'Upload a readable JPG, PNG or WebP flyer at least 300 pixels on each side.',
                });
            }
            await file(id).save(bytes, {
                resumable: false,
                metadata: {
                    contentType: 'image/jpeg',
                    cacheControl: 'private, no-store',
                },
                preconditionOpts: {
                    ifGenerationMatch: 0,
                },
            });
        },
        async read(id) {
            return (await file(id).download())[0].toString('base64');
        },
        async remove(id) {
            await file(id).delete({
                ignoreNotFound: true,
            });
        },
    };
}
function eventBilling(stripe, live, goodIntent) {
    const assert = (value) => {
        if (!value) throw Error('Event payment needs review');
    };
    async function invite(x) {
        assert(x.terms === EVENT_TERMS && x.reviewed && x.postDate < x.date);
        const metadata = {
            program: EVENT_TERMS,
            application: x.id,
            postDate: x.postDate,
            eventDate: x.date,
        };
        const key = 'cs-event-' + x.id + '-' + x.revision;
        const customer = await stripe.customers.create(
            {
                email: x.email,
                name: x.name,
                metadata,
            },
            {
                idempotencyKey: key + '-contact',
            },
        );
        const expires_at = Math.floor(
            Math.min(x.issuingSince + 23 * 3600000, cutoff(x.postDate) - 60000) / 1000,
        );
        const session = await stripe.checkout.sessions.create(
            {
                mode: 'payment',
                customer: customer.id,
                client_reference_id: x.id,
                metadata,
                integration_identifier:
                    'cerney_event_' +
                    Array.from(createHash('sha256').update(x.id).digest().subarray(0, 8), (b) =>
                        String.fromCharCode(97 + (b % 26)),
                    ).join(''),
                allowed_payment_method_types: ['card'],
                expires_at,
                payment_intent_data: {
                    metadata,
                },
                line_items: [
                    {
                        quantity: 1,
                        price_data: {
                            currency: 'usd',
                            unit_amount: 25000,
                            product_data: {
                                name: 'Cerney Selects event promotion',
                                description: x.name + ' • ' + x.date,
                            },
                        },
                    },
                ],
                custom_text: {
                    submit: {
                        message:
                            'One-time $250 payment for a Cerney Selects website listing and one sponsored Instagram feed post on ' +
                            x.postDate +
                            ' (Pacific). You provide the flyer. We may edit your description for clarity and editorial standards. No TikTok post or news coverage.',
                    },
                },
                success_url: 'https://cerneyselects.com/?eventPayment=received#events',
                cancel_url: 'https://cerneyselects.com/#events',
            },
            {
                idempotencyKey: key,
            },
        );
        assert(
            session.livemode === live &&
                session.mode === 'payment' &&
                session.customer === customer.id &&
                session.amount_total === 25000 &&
                session.currency === 'usd' &&
                session.url?.startsWith('https://checkout.stripe.com/'),
        );
        return session;
    }
    async function check(x, now) {
        const s = await stripe.checkout.sessions.retrieve(x.session, {
            expand: ['payment_intent'],
        });
        assert(
            s.livemode === live &&
                s.mode === 'payment' &&
                s.customer === x.customer &&
                s.client_reference_id === x.id &&
                s.metadata.program === EVENT_TERMS &&
                s.metadata.application === x.id &&
                s.metadata.postDate === x.postDate &&
                s.metadata.eventDate === x.date &&
                s.amount_total === 25000 &&
                s.currency === 'usd',
        );
        if (s.status === 'expired')
            return {
                status: 'approved',
                paid: false,
                url: null,
                session: null,
                customer: null,
            };
        if (s.status !== 'complete') return null;
        const paid = s.payment_status === 'paid' && (await goodIntent(s.payment_intent, x.customer, 25000));
        if (!paid)
            return {
                status: 'review',
                paid: false,
                url: null,
            };
        if (x.status === 'active' && x.paid) return null;
        return {
            status: x.date < day(now) ? 'review' : 'active',
            paid: true,
            url: null,
            paidAt: now,
        };
    }
    return {
        invite,
        check,
    };
}
module.exports = {
    EVENT_TERMS,
    validPost,
    cutoff,
    visible,
    flyerStore,
    eventBilling,
};
