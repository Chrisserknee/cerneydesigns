'use strict';
const { randomUUID } = require('node:crypto');
const { EVENT_TERMS, validPost, cutoff, visible } = require('./event-promotion');
const TERMS = 'nonprofit-12x250-v1';
const localDate = (time) =>
    new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'America/Los_Angeles',
    }).format(time);
function months(now) {
    const [year, month] = localDate(now).split('-').map(Number);
    return Array.from(
        {
            length: 12,
        },
        (_, i) => new Date(Date.UTC(year, month - 1 + i, 1)).toISOString().slice(0, 7),
    );
}
// Leave time for a 24-hour Checkout session and a reconciliation pass.
function requestMonths(now) {
    const earliest = localDate(now + 26 * 3600000).slice(0, 7);
    return months(now).filter((m) => m >= earliest);
}
function requireThat(value, message, status = 400) {
    if (!value)
        throw Object.assign(new Error(message), {
            publicMessage: message,
            status,
        });
}
function clean(value, max, optional = false) {
    const s = typeof value === 'string' ? value.trim() : '';
    requireThat(
        (optional || s) && s.length <= max && !/[\x00-\x1f]/.test(s),
        'Check the required fields and lengths.',
    );
    return s;
}
function link(value, optional = false) {
    const s = clean(value, 500, optional);
    if (!s) return '';
    const url = URL.canParse(s) && new URL(s);
    requireThat(
        url && url.protocol === 'https:' && url.hostname.includes('.') && !url.username && !url.password,
        'Please use a full HTTPS link.',
    );
    return url.href;
}
function submission(b, now) {
    requireThat(
        ['nonprofit', 'event'].includes(b.kind) && b.agree === true && !b.fax,
        'Confirm the submission terms.',
    );
    const email = clean(b.email, 200).toLowerCase();
    requireThat(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'Check the contact email.');
    const x = {
        id: randomUUID(),
        kind: b.kind,
        name: clean(b.name, 90),
        email,
        website: link(b.website),
        summary: clean(typeof b.summary === 'string' ? b.summary.replace(/[\r\n]+/g, ' ') : '', 340),
        created: now,
        status: 'pending',
        revision: 0,
    };
    if (b.kind === 'event') {
        x.date = clean(b.date, 10);
        requireThat(
            /^\d{4}-\d\d-\d\d$/.test(x.date) &&
                x.date >= localDate(now) &&
                Number.isFinite(Date.parse(x.date)) &&
                new Date(x.date).toISOString().startsWith(x.date),
            'Choose a valid upcoming date.',
        );
        x.time = clean(b.time, 5);
        requireThat(/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time), 'Check the start time.');
        x.place = clean(b.place, 145);
        requireThat(b.terms === EVENT_TERMS, 'Please refresh and review the new $250 event promotion terms.');
        requireThat(
            validPost(b.postDate, x.date, now),
            'Choose an Instagram date after today and before the event.',
        );
        x.postDate = b.postDate;
        x.terms = EVENT_TERMS;
        x.originalSummary = x.summary;
        requireThat(
            typeof b.flyer === 'string' && b.flyer.length > 0 && b.flyer.length <= 2200000,
            'Attach your event flyer.',
        );
    } else {
        x.donate = link(b.donate, true);
        x.terms = TERMS;
    }
    return x;
}
function reserved(x) {
    return (
        x.kind === 'nonprofit' &&
        ['approved', 'issuing', 'waiting', 'scheduled', 'active', 'unpaid', 'completed', 'review'].includes(
            x.status,
        )
    );
}
function eventsForPartner(rows, x, now) {
    const e = rows.find((y) => y.id === x.eventId && visible(y, now));
    return e
        ? {
              name: e.name,
              date: e.date,
              website: e.website,
          }
        : undefined;
}
function published(rows, now) {
    const events = [],
        partners = [];
    for (const x of rows) {
        if (x.hidden || x.status !== 'active') continue;
        const { name, website, summary } = x;
        if (x.kind === 'event') {
            if (visible(x, now))
                events.push({
                    name,
                    website,
                    summary,
                    date: x.date,
                    time: x.time,
                    place: x.place,
                    photo: '/api/spotlight?handler=community&flyer=' + x.id,
                    sponsored: true,
                });
        } else if (
            x.kind === 'nonprofit' &&
            x.terms === TERMS &&
            x.reviewed &&
            x.month &&
            x.paidUntil > now &&
            x.termEnd > now
        ) {
            partners.push({
                name,
                website,
                summary,
                month: x.month,
                donate: x.donate,
                video: x.video,
                photo: x.photo,
                event: x.eventId ? eventsForPartner(rows, x, now) : undefined,
            });
        }
    }
    const available = requestMonths(now).filter((m) => !rows.some((x) => reserved(x) && x.month === m));
    return {
        today: localDate(now),
        months: months(now),
        accepting: available.length > 0,
        events: events.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)),
        partners: partners.sort((a, b) => a.month.localeCompare(b.month)),
    };
}
// Keep the month reservation and approval in the same conditional write.
// Never run external effects in a transaction that can be retried.
function bucketStore(bucket) {
    const name = '_spotlight/v1/live/community/requests.json';
    const file = bucket.file(name);
    async function snapshot() {
        try {
            const [metadata] = await file.getMetadata();
            const [bytes] = await bucket
                .file(name, {
                    generation: metadata.generation,
                })
                .download();
            return {
                rows: JSON.parse(bytes.toString()),
                generation: metadata.generation,
            };
        } catch (e) {
            if (Number(e.code) !== 404) throw e;
            if ((await file.exists())[0]) return snapshot();
            return {
                rows: [],
                generation: 0,
            };
        }
    }
    return {
        read: async () => (await snapshot()).rows,
        async write(change) {
            for (let i = 0; i < 6; i++) {
                const { rows, generation } = await snapshot();
                const result = change(rows);
                try {
                    await file.save(JSON.stringify(rows), {
                        resumable: false,
                        metadata: {
                            cacheControl: 'private, no-store',
                            contentType: 'application/json',
                        },
                        preconditionOpts: {
                            ifGenerationMatch: generation,
                        },
                    });
                    return result;
                } catch (e) {
                    if (Number(e.code) !== 412) throw e;
                }
            }
            requireThat(false, 'Refresh and try again.', 409);
        },
    };
}
function service({
    store,
    billing,
    eventBilling,
    flyers,
    remind,
    notify,
    inviteRenewal,
    clock = Date.now,
    allowCheckout = true,
}) {
    async function update(x, changes) {
        return store.write((rows) => {
            const row = rows.find((y) => y.id === x.id);
            requireThat(
                row && row.revision === x.revision,
                'Request changed. Reload before continuing.',
                409,
            );
            Object.assign(row, changes, {
                revision: x.revision + 1,
            });
            return row;
        });
    }
    async function handle(b) {
        const now = clock();
        if (b.action === 'stripe-event') {
            const row = (await store.read()).find((x) => x.id === b.id);
            if (row && row.customer && row.customer === b.customer) await sync(row);
            return {
                ok: true,
            };
        }
        if (b.action === 'flyer') {
            const row = (await store.read()).find((x) => x.id === b.id && x.terms === EVENT_TERMS);
            requireThat(
                row && (visible(row, now) || (b.owner === true && row.status !== 'declined')),
                'Flyer unavailable.',
            );
            return {
                bytes: await flyers.read(row.id),
                public: !!visible(row, now),
            };
        }
        if (b.action === 'read') return published(await store.read(), now);
        if (b.action === 'apply') {
            const x = submission(b, now);
            const validate = (rows) => {
                requireThat(
                    !rows.some(
                        (y) =>
                            y.kind === x.kind &&
                            y.name.toLowerCase() === x.name.toLowerCase() &&
                            y.date === x.date &&
                            !['declined', 'completed', 'canceled'].includes(y.status),
                    ),
                    'A matching submission already exists. Contact Cerney Media for changes.',
                    409,
                );
                requireThat(
                    rows.filter((y) => y.created > now - 3600000 && y.email === x.email).length < 4,
                    'Please contact Cerney Media for additional requests.',
                    409,
                );
                if (x.kind === 'nonprofit')
                    requireThat(
                        requestMonths(now).some((m) => !rows.some((y) => reserved(y) && y.month === m)),
                        'All months are currently reserved. Please contact Cerney Media.',
                        409,
                    );
                if (b.source) {
                    requireThat(
                        rows.filter((y) => y.created > now - 3600000 && y.source === b.source).length < 10,
                        'Please try again later.',
                        409,
                    );
                    x.source = b.source;
                }
            };
            if (x.kind === 'event') {
                validate(await store.read());
                await flyers.save(x.id, b.flyer);
            }
            try {
                await store.write((rows) => {
                    validate(rows);
                    rows.push(x);
                });
            } catch (err) {
                if (x.kind === 'event' && err.status === 409) await flyers.remove(x.id);
                throw err;
            }
            await alert(x);
            return {
                received: true,
            };
        }
        if (b.action === 'list')
            return {
                rows: await store.read(),
                months: requestMonths(now),
                today: localDate(now),
                billingReady: !!billing && allowCheckout,
                eventBillingReady: !!eventBilling,
            };
        if (b.action === 'checkout' || b.action === 'sync') {
            let x = (await store.read()).find((y) => y.id === b.id);
            requireThat(x && x.revision === b.revision, 'Refresh the queue.', 409);
            const event = x.kind === 'event';
            const adapter = event ? eventBilling : billing;
            const open = () =>
                event
                    ? x.terms === EVENT_TERMS && cutoff(x.postDate) > now + 35 * 60000
                    : requestMonths(now).includes(x.month);
            if (b.action === 'checkout') {
                requireThat(
                    adapter && (event || allowCheckout),
                    'Payment links are currently disabled.',
                    409,
                );
                // Take the reservation lock before calling Stripe. Retries use the same revision.
                if (x.status === 'approved' && open())
                    x = await update(x, {
                        status: 'issuing',
                        issuingSince: now,
                    });
                requireThat(
                    x.status === 'issuing' && now - x.issuingSince < 23 * 3600000 && open(),
                    event
                        ? 'Confirm a future Instagram date before checkout.'
                        : 'Confirm a spotlight month with at least 26 hours left for checkout.',
                    409,
                );
                const session = await adapter.invite(x);
                await update(x, {
                    status: 'waiting',
                    session: session.id,
                    customer: session.customer,
                    url: session.url,
                });
            } else await sync(x);
            return {
                ok: true,
            };
        }
        const result = await store.write((rows) => {
            const x = rows.find((y) => y.id === b.id);
            requireThat(x && x.revision === b.revision, 'Refresh the queue.', 409);
            if (b.action === 'approve' || b.action === 'decline') {
                requireThat(x.status === 'pending' || x.status === 'approved', 'Already processed.', 409);
                if (b.action === 'decline') x.status = 'declined';
                else if (x.kind === 'event') {
                    requireThat(
                        x.terms === EVENT_TERMS && validPost(x.postDate, x.date, now),
                        'The requested post date has passed. Contact the organizer before resubmission.',
                    );
                    if (b.summary !== undefined) x.summary = clean(b.summary.replace(/[\r\n]+/g, ' '), 340);
                    x.status = 'approved';
                } else {
                    requireThat(
                        requestMonths(now).includes(b.month),
                        'Choose a month in the next 12 months.',
                    );
                    requireThat(
                        !rows.some((y) => y !== x && reserved(y) && y.month === b.month),
                        'That month is reserved. Choose another.',
                        409,
                    );
                    x.month = b.month;
                    x.status = 'approved';
                }
                x.reviewed = now;
            } else if (b.action === 'visibility') {
                requireThat(x.status === 'active', 'Listing is not active.', 409);
                requireThat(typeof b.hidden === 'boolean', 'Choose a visibility setting.');
                x.hidden = b.hidden;
            } else if (x.kind === 'event' && b.action === 'edit') {
                requireThat(
                    !['declined', 'issuing'].includes(x.status),
                    'This request cannot be edited.',
                    409,
                );
                x.summary = clean(
                    typeof b.summary === 'string' ? b.summary.replace(/[\r\n]+/g, ' ') : '',
                    340,
                );
            } else if (x.kind === 'event' && b.action === 'posted') {
                requireThat(
                    x.status === 'active' && x.paid && !x.postedAt,
                    'Only paid events can be marked posted.',
                    409,
                );
                x.postedAt = now;
            } else if (b.action === 'media' && x.kind === 'nonprofit') {
                requireThat(x.status !== 'issuing', 'Finish creating the payment link first.', 409);
                x.video = link(b.video, true);
                x.photo = link(b.photo, true);
                x.eventId = clean(b.eventId, 40, true);
                requireThat(
                    !x.eventId || eventsForPartner(rows, x, now),
                    'Choose a published upcoming event.',
                );
            } else requireThat(false, 'Unknown action.');
            x.revision++;
            return {
                discardFlyer: x.kind === 'event' && b.action === 'decline',
            };
        });
        if (result.discardFlyer) await flyers.remove(b.id);
        return {
            ok: true,
        };
    }
    async function alert(x) {
        if (!notify) return;
        try {
            await notify(x);
            await store.write((rows) => {
                rows.find((y) => y.id === x.id).alerted = true;
            });
        } catch {
            console.error('Community review notification pending');
        }
    }
    async function sync(x) {
        if (!['waiting', 'scheduled', 'active', 'unpaid'].includes(x.status)) return;
        if (x.kind === 'event') {
            if (!eventBilling || (x.status === 'active' && x.date < localDate(clock()))) return;
            const patch = await eventBilling.check(x, clock());
            let row = patch ? await update(x, patch) : x;
            if (remind && row.status === 'active' && row.paid && !row.postedAt) {
                const due = localDate(clock()) >= row.postDate;
                const key = due ? 'dueSent' : 'scheduledSent';
                if (!row[key]) {
                    await remind(row, due);
                    await update(row, {
                        [key]: clock(),
                    });
                }
            }
            return;
        }
        const patch = await billing.check(x, clock());
        const row = patch ? await update(x, patch) : x;
        await renewal(row);
    }
    async function renewal(x) {
        if (x.status !== 'completed' || x.renewalSent || !inviteRenewal || x.paidInstallments !== 12) return;
        await inviteRenewal(x);
        await update(x, {
            renewalSent: clock(),
        });
    }
    async function reconcile() {
        let failed = false;
        for (const x of await store.read()) {
            if (!x.alerted && x.status === 'pending') await alert(x);
            if (x.kind === 'nonprofit' || x.terms === EVENT_TERMS)
                try {
                    if (x.status === 'completed') await renewal(x);
                    else await sync(x);
                } catch {
                    failed = true;
                }
        }
        if (failed) throw new Error('Community billing reconciliation needs review.');
    }
    return {
        handle,
        reconcile,
    };
}
module.exports = { service, bucketStore, months, published, TERMS };
