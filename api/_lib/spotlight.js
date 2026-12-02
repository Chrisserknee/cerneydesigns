'use strict';

const crypto = require('node:crypto');
const Stripe = require('stripe');
const socials = require('../../localspotlight/social-links');
const { bannerUrl } = require('./spotlight-banner-url');
const { moderationConfig, callModeration } = require('./spotlight-moderation');
const { currentPaymentIsValid, invoicePaymentIsValid } = require('./spotlight-payment');
const { billingTerms, invoiceTerms } = require('./spotlight-custom-plans');

const { reconcileCustomBilling } = require('./spotlight-custom-billing');
const { membershipBadge } = require('./spotlight-badges');
const { complimentaryListings } = require('./spotlight-complimentary');

const MARKER = 'local_spotlight_v1';
const API_VERSION = '2026-08-26.dahlia';
const COOKIE_NAME = '__Host-cc_spotlight';
const COOKIE_SECONDS = 180 * 24 * 60 * 60;
const exclusive = require('../../functions-spotlight/exclusive-membership');
const PRICE = Object.freeze({ amount: 10000, currency: 'usd', interval: 'month' });
const CATEGORIES = Object.freeze([
    'Food & Restaurants',
    'Drinks & Nightlife',
    'Home & Property',
    'Shopping & Local Makers',
    'Health & Wellness',
    'Family & Community',
    'Experiences & Entertainment',
    'Professional Services',
    'Auto & Transportation',
    'Farms, Outdoors & Local Living',
]);
const BASE_PUBLIC_FIELDS = ['businessName', 'category', 'city', 'description', 'website', 'phone', 'logoUrl'];
const PUBLIC_FIELDS = [...BASE_PUBLIC_FIELDS, 'address', 'bannerSourceUrl', ...socials.platforms.map(item => item.field)];
const META_FIELDS = { businessName: 'business_name', category: 'category', city: 'city', description: 'description', website: 'website', phone: 'phone', address: 'business_address', logoUrl: 'logo_url', bannerSourceUrl: 'banner_source_url', ...Object.fromEntries(socials.platforms.map(item => [item.field, item.metadata])) };
const WEBHOOK_EVENTS = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'invoice.paid', 'invoice.payment_failed', 'customer.subscription.updated', 'customer.subscription.deleted', 'refund.created', 'refund.updated', 'refund.failed']);

class SpotlightError extends Error {
    constructor(message, status = 400, code = 'INVALID_REQUEST') { super(message); this.status = status; this.code = code; }
}

function config() {
    const nonProduction = ['preview', 'development'].includes(process.env.VERCEL_ENV);
    const configuredKey = String(process.env.SPOTLIGHT_STRIPE_SECRET_KEY || (!nonProduction && process.env.STRIPE_SECRET_KEY) || '').trim();
    // Preview/development must use an explicitly configured sandbox key. Never fall
    // back to the existing store's live key or allow a live key to accept test orders.
    const keyPattern = process.env.VERCEL_ENV === 'production' ? /^(?:sk|rk)_live_/ : /^(?:sk|rk)_test_/;
    const secret = keyPattern.test(configuredKey) ? configuredKey : '';
    const signingSecret = String(process.env.SPOTLIGHT_SESSION_SECRET || process.env.ADMIN_SESSION_SECRET || '');
    const priceId = String(process.env.SPOTLIGHT_PRICE_ID || '').trim();
    const webhookSecret = String(process.env.SPOTLIGHT_WEBHOOK_SECRET || '').trim();
    const portalConfigurationId = String(process.env.SPOTLIGHT_PORTAL_CONFIGURATION_ID || '').trim();
    let siteUrl = '';
    try {
        const url = new URL(process.env.SPOTLIGHT_SITE_URL || (nonProduction ? process.env.SITE_URL : 'https://cerneyselects.com') || 'https://cerneyselects.com');
        if (url.protocol === 'https:' && !url.username && !url.password) siteUrl = url.origin;
    } catch { /* Invalid configuration fails closed. */ }
    const portalLoginUrl = safeStripeUrl(process.env.SPOTLIGHT_PORTAL_LOGIN_URL, 'billing.stripe.com');
    const moderationReady = moderationConfig().ready;
    const enabled = moderationReady && process.env.SPOTLIGHT_ENABLED === 'true' && Boolean(secret && signingSecret.length >= 32 && /^price_[A-Za-z0-9]+$/.test(priceId) && webhookSecret && /^bpc_[A-Za-z0-9]+$/.test(portalConfigurationId) && siteUrl);
    const memberExtrasEnabled = moderationReady && process.env.SPOTLIGHT_MEMBER_EXTRAS_ENABLED === 'true';
    const memberBillingEnabled = memberExtrasEnabled && process.env.SPOTLIGHT_MEMBER_BILLING_ENABLED === 'true';
    return { exclusivePriceId: /^(?:sk|rk)_live_/.test(secret) ? exclusive.LIVE_PRICE : process.env.SPOTLIGHT_EXCLUSIVE_PRICE_ID, secret, signingSecret, priceId, featuredMembershipPriceId: String(process.env.SPOTLIGHT_FEATURED_MEMBERSHIP_PRICE_ID || ''), webhookSecret, portalConfigurationId, siteUrl, portalLoginUrl, enabled, moderationReady, memberExtrasEnabled, memberBillingEnabled, publicDirectory: process.env.CERNEYSELECTS_PUBLIC === 'true', live: /^(?:sk|rk)_live_/.test(secret) };
}

function safeStripeUrl(value, hostname) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.hostname === hostname && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
}

function createStripe(settings = config()) {
    return new Stripe(settings.secret, { apiVersion: API_VERSION, maxNetworkRetries: 2, timeout: 15000, appInfo: { name: 'Chris Cerney Cerney Selects', version: '1.0.0' } });
}

function validateProfile(input, requireEmail = false) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new SpotlightError('Enter your business details.');
    const profile = {};
    for (const [name, max] of Object.entries({ businessName: 100, category: 50, city: 80, description: 400, website: 300, phone: 40, address: 200, logoUrl: 500, bannerSourceUrl: 500 })) {
        const raw = input[name] === undefined && ['phone', 'address', 'logoUrl', 'bannerSourceUrl'].includes(name) ? '' : input[name];
        if (typeof raw !== 'string') throw new SpotlightError(`Enter a valid ${name}.`);
        const value = (name === 'description' ? raw.replace(/\r\n|\r|\n/g, ' ') : raw).trim();
        if ((!value && !['phone', 'address', 'logoUrl', 'bannerSourceUrl'].includes(name)) || value.length > max || /[\u0000-\u001f\u007f<>]/.test(value)) throw new SpotlightError(`Enter a valid ${name} (up to ${max} characters).`);
        profile[name] = value;
    }
    if (!profile.address) delete profile.address;
    if (!CATEGORIES.includes(profile.category)) throw new SpotlightError('Choose a business category.');
    try {
        const url = new URL(profile.website);
        if (url.protocol !== 'https:' || !url.hostname.includes('.') || url.username || url.password || url.port || url.hostname === 'localhost' || url.hostname.endsWith('.local') || /^[\d.]+$/.test(url.hostname)) throw new Error('Invalid URL');
        profile.website = url.href;
        if (profile.website.length > 300) throw new Error('URL too long');
    } catch { throw new SpotlightError('Enter a complete HTTPS business website address.'); }
    if (profile.phone && (!/^[+\d().\- xext]+$/i.test(profile.phone) || !/\d/.test(profile.phone))) throw new SpotlightError('Enter a valid business phone number.');
    if (profile.logoUrl) {
        try {
            const url = new URL(profile.logoUrl);
            if (url.protocol !== 'https:' || !url.hostname.includes('.') || url.username || url.password || url.port || url.hostname.endsWith('.local') || /^[\d.]+$/.test(url.hostname)) throw new Error('Invalid logo URL');
            profile.logoUrl = url.href;
            if (profile.logoUrl.length > 500) throw new Error('Logo URL too long');
        } catch { throw new SpotlightError('Use a complete HTTPS link for your logo, or leave it blank.'); }
    }
    if (profile.bannerSourceUrl) {
        try {
            const url = new URL(profile.bannerSourceUrl);
            if (url.protocol !== 'https:' || !url.hostname.includes('.') || url.username || url.password || url.port || url.hostname.endsWith('.local') || /^[\d.]+$/.test(url.hostname) || url.href.length > 500) throw new Error('Invalid banner');
            profile.bannerSourceUrl = url.href;
        } catch { throw new SpotlightError('Use a complete HTTPS image link for your banner, or leave it blank.'); }
    } else delete profile.bannerSourceUrl;
    try { Object.assign(profile, socials.read(input)); } catch (error) { throw new SpotlightError(error.message); }
    if (requireEmail) {
        const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
        if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) throw new SpotlightError('Enter a valid billing email.');
        profile.email = email;
    }
    return profile;
}

function profileMetadata(profile) {
    return Object.fromEntries(PUBLIC_FIELDS.map((key) => [META_FIELDS[key], profile[key] || '']));
}

function readProfile(metadata) {
    try { return validateProfile(Object.fromEntries(PUBLIC_FIELDS.map((key) => [key, metadata?.[META_FIELDS[key]] || '']))); }
    catch { return null; }
}

function hmac(value, settings) {
    return crypto.createHmac('sha256', settings.signingSecret).update(`local-spotlight-owner-v1:${value}`).digest('base64url');
}

function setOwnerCookie(response, sessionId, settings) {
    const payload = Buffer.from(JSON.stringify({ v: 1, sessionId, exp: Math.floor(Date.now() / 1000) + COOKIE_SECONDS })).toString('base64url');
    response.setHeader('Set-Cookie', `${COOKIE_NAME}=${payload}.${hmac(payload, settings)}; Max-Age=${COOKIE_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Lax`);
}

function ownerSessionId(request, settings) {
    if (settings.signingSecret.length < 32) return '';
    const cookie = String(request.headers?.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE_NAME}=`));
    if (!cookie) return '';
    const [payload, signature, extra] = cookie.slice(COOKIE_NAME.length + 1).split('.');
    if (!payload || !signature || extra || payload.length > 1000) return '';
    const expected = Buffer.from(hmac(payload, settings));
    const received = Buffer.from(signature);
    if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) return '';
    try {
        const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        return data.v === 1 && data.exp > Date.now() / 1000 && /^cs_(?:live|test)_[A-Za-z0-9]+$/.test(data.sessionId) ? data.sessionId : '';
    } catch { return ''; }
}

function sameOrigin(request, settings) {
    // Browser POSTs must carry an exact Origin; missing Origin never bypasses CSRF checks.
    return Boolean(settings.siteUrl && request.headers?.origin === settings.siteUrl && request.headers?.['sec-fetch-site'] !== 'cross-site');
}

function id(value) { return typeof value === 'string' ? value : value?.id || ''; }
function isSpotlight(subscription) { return subscription?.metadata?.spotlight === MARKER; }
function validPrice(price, settings, amount = PRICE.amount) {
    return price && price.id === settings.priceId && price.currency === PRICE.currency && price.unit_amount === amount && price.type === 'recurring'
        && price.billing_scheme === 'per_unit' && price.recurring?.interval === PRICE.interval && price.recurring?.interval_count === 1 && price.recurring?.usage_type === 'licensed';
}

function validPaidSubscription(subscription, settings, now = Math.floor(Date.now() / 1000)) {
    if (!isSpotlight(subscription) || subscription.status !== 'active' || subscription.livemode !== settings.live || subscription.pause_collection || subscription.trial_end > now) return false;
    if (subscription.items?.has_more || subscription.items?.data?.length !== 1) return false;
    const item = subscription.items.data[0];
    const terms = billingTerms(subscription, settings);
    if (item.quantity !== 1 || !validPrice(item.price, { ...settings, priceId: terms.priceId }, terms.amount) || !Number.isInteger(item.current_period_start) || item.current_period_start <= 0 || item.current_period_start > now || !(item.current_period_end > now)) return false;
    const invoice = subscription.latest_invoice;
    const invoicePrice = invoiceTerms(subscription, settings);
    if (!invoice || typeof invoice !== 'object' || invoice.status !== 'paid' || invoice.livemode !== settings.live || invoice.currency !== PRICE.currency || invoice.amount_paid !== invoicePrice.amount || invoice.amount_due !== invoicePrice.amount || invoice.total !== invoicePrice.amount || invoice.amount_remaining !== 0 || invoice.amount_paid_off_stripe > 0 || invoice.post_payment_credit_notes_amount > 0) return false;
    if (id(invoice.parent?.subscription_details?.subscription) !== subscription.id || id(invoice.customer) !== id(subscription.customer)) return false;
    if (invoice.lines?.has_more || invoice.lines?.data?.length !== 1) return false;
    const line = invoice.lines.data[0];
    if (id(line.pricing?.price_details?.price) !== invoicePrice.priceId || line.quantity !== 1 || line.amount !== invoicePrice.amount || line.currency !== PRICE.currency || line.parent?.subscription_item_details?.proration) return false;
    if (id(line.parent?.subscription_item_details?.subscription_item) !== item.id || !(line.period?.end > now) || line.period.end !== item.current_period_end || line.period.start !== item.current_period_start) return false;
    return true;
}

function publicProfileHash(profile) {
    return crypto.createHash('sha256').update(JSON.stringify(socials.hashEntries(profile, BASE_PUBLIC_FIELDS))).digest('hex');
}

function published(subscription, settings) {
    // Structural eligibility only. Public responses additionally require the
    // fresh canonical payment check in createService().isPublished().
    const profile = readProfile(subscription?.metadata);
    return subscription?.metadata?.spotlight_review_status === 'approved' && subscription.metadata.spotlight_approved_profile === publicProfileHash(profile) && validPaidSubscription(subscription, settings) && subscription.metadata.spotlight_paid_invoice === id(subscription.latest_invoice) && subscription.metadata.spotlight_hidden !== 'true' && Boolean(readProfile(subscription.metadata));
}

function publicListing(subscription) {
    const profile = readProfile(subscription.metadata);
    const listingId = crypto.createHash('sha256').update(`spotlight:${subscription.id}`).digest('hex').slice(0, 20);
    const reviewedBio = require('./spotlight-reviewed-bios.json')[listingId];
    const description = subscription.livemode && reviewedBio?.profileHash === publicProfileHash(profile) ? reviewedBio.description : '';
    const verifiedAddress = require('./spotlight-verified-addresses.json')[listingId];
    const address = subscription.livemode && !profile.address && verifiedAddress?.profileHash === publicProfileHash(profile) ? verifiedAddress.address : '';
    const existingLogo = require('./spotlight-existing-logos.json')[listingId];
    const logo = subscription.livemode && !profile.logoUrl && existingLogo?.profileHash === publicProfileHash(profile) ? existingLogo.url : '';
    const existingBanner = require('./spotlight-existing-banners.json')[listingId];
    const fallback = subscription.livemode && !profile.bannerSourceUrl && existingBanner?.profileHash === publicProfileHash(profile) ? existingBanner.url : '';
    const image = (subscription.metadata.spotlight_banner_profile === publicProfileHash(profile)
        ? bannerUrl(subscription.metadata.spotlight_banner_url, subscription.livemode) : '') || fallback;
    return { id: listingId, ...profile, ...(description ? { description } : {}), ...(address ? { address } : {}), ...(logo ? { logoUrl: logo } : {}), ...(image ? { bannerUrl: image } : {}) };
}

// The Dunnion package was paid separately. Its monthly subscription must stay paused.
function prepaidPartner(sub) {
    return sub?.livemode && sub.id === 'sub_1UcW2APiCHIUlVvne1lvzP5W'
        && id(sub.customer) === 'cus_VdndcSOPZZFxcl'
        && sub.metadata?.spotlight_partnership === 'dunnion-three-month-202611';
}

function createService(stripe, settings = config(), moderation = callModeration) {
    async function isPublished(subscription) {
        if (prepaidPartner(subscription)) {
            const meta = subscription.metadata;
            const profile = readProfile(meta);
            if (!settings.live || !profile || subscription.status !== 'active' || meta.spotlight_hidden === 'true'
                || subscription.pause_collection?.behavior !== 'void' || subscription.pause_collection.resumes_at
                || meta.spotlight_review_status !== 'approved' || meta.spotlight_approved_profile !== publicProfileHash(profile)
                || !/^in_[a-zA-Z0-9]+$/.test(meta.spotlight_paid_invoice || '')
                || (meta.spotlight_partnership_end && !(Number(meta.spotlight_partnership_end) > Date.now() / 1000))) return false;
            const customer = id(subscription.customer);
            const payments = await Promise.all([
                invoicePaymentIsValid(stripe, meta.spotlight_paid_invoice, customer, 10000, settings),
                invoicePaymentIsValid(stripe, 'in_1Udz8UPiCHIUlVvnvSQS7GNc', customer, 140000, settings),
            ]);
            return payments.every(Boolean);
        }
        if (!published(subscription, settings)) return false;
        // Canonical negative results omit the listing. Provider failures instead
        // reach the API's generic 502, never masquerading as an empty directory.
        return currentPaymentIsValid(stripe, subscription, settings);
    }

    async function publicationStates(subscriptions) {
        const states = new Array(subscriptions.length).fill(false);
        let nextIndex = 0;
        let failed = false;
        let verificationError;
        // At most four subscriptions (eight parallel charge/refund reads) are
        // verified at once; unpublished candidates require no payment API calls.
        await Promise.all(Array.from({ length: Math.min(4, subscriptions.length) }, async () => {
            while (!failed && nextIndex < subscriptions.length) {
                const index = nextIndex++;
                try { states[index] = await isPublished(subscriptions[index]); }
                catch (error) {
                    if (!failed) verificationError = error;
                    failed = true;
                }
            }
        }));
        // Finish the bounded in-flight batch before returning an outage, without
        // continuing to read the rest of a large directory in the background.
        if (failed) throw verificationError;
        return states;
    }

    async function subscriptionById(subscriptionId) {
        return stripe.subscriptions.retrieve(subscriptionId, { expand: ['latest_invoice'] });
    }

    async function owner(request) {
        const sessionId = ownerSessionId(request, settings);
        if (!sessionId) return null;
        let session;
        try { session = await stripe.checkout.sessions.retrieve(sessionId); }
        catch (error) { if (error.code === 'resource_missing') return null; throw error; }
        if (session.mode !== 'subscription' || session.metadata?.spotlight !== MARKER || session.livemode !== settings.live) return null;
        const subscription = id(session.subscription) ? await subscriptionById(id(session.subscription)) : null;
        if (subscription && (!isSpotlight(subscription) || subscription.metadata.owner_key !== session.metadata.owner_key || id(subscription.customer) !== id(session.customer))) return null;
        return { session, subscription };
    }

    async function ownerStatus(record) {
        if (!record) return { status: 'none', canManage: false, published: false };
        const { session, subscription } = record;
        if (!subscription) return { status: session.status === 'expired' ? 'expired' : 'pending', profile: readProfile(session.metadata), canManage: false, published: false };
        const status = ['canceled', 'incomplete_expired'].includes(subscription.status) ? 'canceled'
            : ['past_due', 'unpaid', 'paused'].includes(subscription.status) ? 'past_due'
                : subscription.status === 'active' ? 'active' : 'pending';
        const isPublic = await isPublished(subscription);
        const extrasEligible = settings.memberExtrasEnabled === true && (isPublic || await paidMember(record));
        return { status, paymentConfirmed: session.payment_status === 'paid', reviewStatus: subscription.metadata.spotlight_review_status || 'pending', declineReason: subscription.metadata.spotlight_decline_reason || '', refundStatus: subscription.metadata.spotlight_refund_status || 'not_requested', canEdit: false, hidden: subscription.metadata.spotlight_hidden === 'true', profile: readProfile(subscription.metadata), canManage: Boolean(id(subscription.customer) && settings.portalConfigurationId), published: isPublic, extrasEligible, extrasManageAvailable: settings.memberBillingEnabled === true && session.payment_status === 'paid', cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end || subscription.cancel_at), currentPeriodEnd: subscription.items?.data?.[0]?.current_period_end || null };
    }

    async function paidMember(record) {
        const sub = record?.subscription;
        if (!sub || record.session.payment_status !== 'paid' || !['pending', 'approving', 'approved'].includes(sub.metadata?.spotlight_review_status)) return false;
        // The initial $100 is paid before moderation temporarily holds renewals.
        // Only that specific review hold is ignored for access to the offers.
        const reviewHold = ['pending', 'approving'].includes(sub.metadata.spotlight_review_status) && sub.pause_collection?.behavior === 'void';
        const candidate = reviewHold ? { ...sub, pause_collection: null } : sub;
        return validPaidSubscription(candidate, settings) && await currentPaymentIsValid(stripe, sub, settings);
    }

    async function memberExtras(request, body = {}) {
        if (!settings.memberExtrasEnabled) throw new SpotlightError('Member options are not available yet.', 503, 'EXTRAS_DISABLED');
        const record = await owner(request);
        if (['member-orders', 'member-cancel'].includes(body.op)) {
            // A lapsed or refunded member must retain access to cancel an
            // existing add-on. This endpoint never reveals new offers.
            if (!record?.subscription || record.session.payment_status !== 'paid') throw new SpotlightError('Membership login required.', 403, 'PAID_MEMBER_REQUIRED');
            return moderation(body.op, { subscriptionId: record.subscription.id, ...(body.op === 'member-cancel' ? { requestId: body.requestId, confirmed: body.confirmed === true } : {}) });
        }
        if (!await paidMember(record)) throw new SpotlightError('A current, paid $100 membership is required to view member options.', 403, 'PAID_MEMBER_REQUIRED');
        const sub = record.subscription;
        const canRequest = await isPublished(sub) && !sub.cancel_at_period_end && !sub.cancel_at;
        const payload = { subscriptionId: sub.id };
        const operation = ['member-request', 'member-checkout'].includes(body.op) ? body.op : 'member-status';
        if (operation === 'member-checkout') {
            if (!settings.memberBillingEnabled) throw new SpotlightError('Member checkout is being prepared. No payment has been taken.', 503, 'BILLING_DISABLED');
            if (!canRequest) throw new SpotlightError('An approved, continuing membership is required.', 409, 'MEMBER_REVIEW_REQUIRED');
            Object.assign(payload, { requestId: body.requestId, version: body.version, consent: body.consent === true });
        }
        if (operation === 'member-request') {
            if (!canRequest) throw new SpotlightError('Requests open after your listing is approved, while your membership is continuing.', 409, 'MEMBER_REVIEW_REQUIRED');
            if (['featured', 'mustache'].includes(body.offer)) throw new SpotlightError('For a new exclusive partnership ($1,000/month), contact cerneymedia@gmail.com to confirm specialty availability.', 409, 'EXCLUSIVE_INQUIRY_REQUIRED');
            const customer = await stripe.customers.retrieve(id(sub.customer));
            if (customer.deleted || customer.livemode !== settings.live || !customer.email) throw new SpotlightError('Contact Chris to confirm your billing email.', 409, 'BILLING_EMAIL_REQUIRED');
            Object.assign(payload, { requestId: body.requestId, offer: body.offer, specialty: body.specialty, area: body.area, notes: body.notes, consent: body.consent === true, businessName: readProfile(sub.metadata)?.businessName, email: customer.email });
        }
        try {
            const result = await moderation(operation, payload);
            // Keep legacy specialty quotes available to the members who requested them.
            if (Array.isArray(result.offers)) result.offers = result.offers.filter(offer =>
                !['featured', 'mustache'].includes(offer.id) || result.requests?.some(order => order.offer === offer.id));
            return { ...result, canRequest, purchasesEnabled: settings.memberBillingEnabled === true && result.purchasesEnabled === true };
        } catch (error) {
            if ([400, 403, 404, 409, 503].includes(error.status)) throw new SpotlightError(error.message, error.status, error.code);
            throw error;
        }
    }

    async function listSubscriptions(status = 'active') {
        const subscriptions = [];
        let startingAfter;
        // Explicit bounded pagination avoids silent partial results as the directory grows.
        for (let page = 0; page < 20; page += 1) {
            const result = await stripe.subscriptions.list({ status, limit: 100, expand: ['data.latest_invoice'], ...(startingAfter ? { starting_after: startingAfter } : {}) });
            subscriptions.push(...result.data.filter(isSpotlight));
            if (!result.has_more) return subscriptions;
            if (!result.data.length) throw new Error('Invalid Stripe pagination');
            startingAfter = result.data[result.data.length - 1].id;
        }
        throw new Error('Spotlight pagination limit exceeded');
    }

    async function directory() {
        const subscriptions = settings.secret && settings.priceId ? await listSubscriptions() : [];
        const states = await publicationStates(subscriptions);
        const members = subscriptions.filter((_, index) => states[index]);
        const listings = members.map(sub => {
            const badge = prepaidPartner(sub) ? 'featured-partner' : membershipBadge(sub, settings);
            return { ...publicListing(sub), ...(badge ? { membershipBadge: badge } : {}), ...(badge === 'exclusive-specialty' ? { exclusiveSpecialty: sub.metadata.spotlight_specialty } : {}) };
        });
        if (settings.memberBillingEnabled) {
            for (let start = 0; start < members.length; start += 4) await Promise.all(members.slice(start, start + 4).map(async (sub, offset) => {
                if (prepaidPartner(sub)) return;
                const featured = await moderation('member-entitlement', { subscriptionId: sub.id });
                if (featured?.specialty && featured.area === 'Monterey County') {
                    listings[start + offset].featured = { specialty: featured.specialty, area: featured.area };
                    // A verified active $150/month add-on plus the published $100 base plan.
                    if (['featured', 'mustache'].includes(featured.offer) && !listings[start + offset].membershipBadge) listings[start + offset].membershipBadge = 'featured-partner';
                }
            }));
        }
        listings.push(...complimentaryListings(settings, validateProfile, listings));
        return { listings: listings.sort((a, b) => Number(!!b.featured) - Number(!!a.featured) || a.businessName.localeCompare(b.businessName)), checkoutEnabled: settings.enabled, featuredCheckoutEnabled: settings.enabled && /^price_[A-Za-z0-9]+$/.test(settings.featuredMembershipPriceId || ''), exclusiveSpecialties: settings.enabled && settings.exclusivePriceId ? exclusive.specialties.filter(name => !listings.some(row => (row.exclusiveSpecialty || row.featured?.specialty || '').toLowerCase() === name.toLowerCase())) : [], price: PRICE, portalLoginUrl: settings.portalLoginUrl };
    }

    async function checkout(request, response, body) {
        if (!settings.enabled) throw new SpotlightError('Spotlight sign-ups are not available yet.', 503, 'CHECKOUT_DISABLED');
        if (body.consent !== true) throw new SpotlightError('Agree to the monthly subscription terms before continuing.');
        if (typeof body.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.requestId)) throw new SpotlightError('Refresh the page and try again.');
        const plan = body.plan === undefined ? 'standard' : body.plan;
        if (!['standard', 'featured', 'exclusive'].includes(plan)) throw new SpotlightError('Choose a valid membership plan.');
        const specialty = plan === 'exclusive' ? body.specialty : '';
        if (plan === 'exclusive' && !exclusive.specialties.includes(specialty)) throw new SpotlightError('Choose an available business specialty.');
        const selectedPriceId = plan === 'exclusive' ? settings.exclusivePriceId : plan === 'featured' ? settings.featuredMembershipPriceId : settings.priceId;
        const amount = plan === 'exclusive' ? 100000 : plan === 'featured' ? 25000 : 10000;
        if (!selectedPriceId) throw new SpotlightError('This plan is not available yet.', 503, 'INVALID_CONFIGURATION');
        const profile = validateProfile(body.profile, true);
        if (specialty && !(await directory()).exclusiveSpecialties.includes(specialty)) throw new SpotlightError('This specialty already has a partner.', 409, 'SPECIALTY_UNAVAILABLE');
        const profileHash = crypto.createHash('sha256').update(JSON.stringify({ profile, plan, ...(specialty ? { specialty } : {}) })).digest('hex');
        const existing = await owner(request);
        if (existing?.subscription && !['canceled', 'incomplete_expired'].includes(existing.subscription.status)) throw new SpotlightError('You already have a Spotlight subscription. Manage your existing spot below.', 409, 'EXISTING_SUBSCRIPTION');
        if (existing?.session.status === 'open') {
            if (existing.session.metadata.profile_hash === profileHash) {
                const url = safeStripeUrl(existing.session.url, 'checkout.stripe.com');
                if (url) { setOwnerCookie(response, existing.session.id, settings); return { url }; }
            }
            await stripe.checkout.sessions.expire(existing.session.id);
        }
        const price = await stripe.prices.retrieve(selectedPriceId);
        if (!price.active || !validPrice(price, { ...settings, priceId: selectedPriceId }, amount) || price.livemode !== settings.live) throw new SpotlightError('Spotlight billing is not available yet.', 503, 'INVALID_CONFIGURATION');
        // A signed previous session scopes a new attempt after expiry/cancellation.
        // Retrying a lost response with the same previous cookie remains idempotent,
        // while a completed/expired Checkout can never be resurrected for 24 hours.
        const previousSession = existing?.session.id || 'initial';
        const ownerKey = hmac(`checkout:${body.requestId.toLowerCase()}:${previousSession}:${plan}`, settings);
        const metadata = { spotlight: MARKER, spotlight_plan: plan, ...(specialty ? { spotlight_specialty: specialty } : {}), spotlight_review_status: 'pending', owner_key: ownerKey, profile_hash: profileHash, ...profileMetadata(profile) };
        const session = await stripe.checkout.sessions.create({
            mode: 'subscription', integration_identifier: 'spotlight_qcnrhwka',
            line_items: [{ price: selectedPriceId, quantity: 1 }],
            customer_email: profile.email,
            metadata,
            subscription_data: { metadata, billing_mode: { type: 'flexible' } },
            success_url: `${settings.siteUrl}/apply/?checkout=success`,
            cancel_url: `${settings.siteUrl}/apply/?checkout=canceled`,
            billing_address_collection: 'auto',
            custom_text: { submit: { message: `You pay $${amount / 100} now. Your listing is reviewed within one business week (5 business days) and appears only if approved. If declined, we cancel the subscription, refund your payment, and email you the reason. Approved listings renew at $${amount / 100}/month until canceled.` } },
        }, { idempotencyKey: `spotlight-checkout-${ownerKey}` });
        const url = safeStripeUrl(session.url, 'checkout.stripe.com');
        if (!url || !/^cs_(?:live|test)_[A-Za-z0-9]+$/.test(session.id)) throw new Error('Stripe did not return a Checkout URL');
        setOwnerCookie(response, session.id, settings);
        return { url };
    }

    async function status(request, response) {
        const record = await owner(request);
        if (record) setOwnerCookie(response, record.session.id, settings);
        return ownerStatus(record);
    }

    async function portal(request) {
        const record = await owner(request);
        if (!record?.subscription || !id(record.subscription.customer)) throw new SpotlightError('Open this page in the browser used to purchase your spot, or use the billing email sign-in link.', 401, 'OWNER_REQUIRED');
        if (!settings.portalConfigurationId) throw new SpotlightError('Billing management is temporarily unavailable.', 503);
        const session = await stripe.billingPortal.sessions.create({ customer: id(record.subscription.customer), configuration: settings.portalConfigurationId, return_url: `${settings.siteUrl}/apply/#manage` });
        const url = safeStripeUrl(session.url, 'billing.stripe.com');
        if (!url) throw new Error('Stripe did not return a billing portal URL');
        return { url };
    }

    async function update(request, body) {
        const record = await owner(request);
        if (!record?.subscription) throw new SpotlightError('Your listing session is required to edit this spot.', 401, 'OWNER_REQUIRED');
        throw new SpotlightError('Listing details are locked for review. Contact cerneymedia@gmail.com to request a change.', 409, 'REVIEW_REQUIRED');
    }

    async function adminList() {
        const subscriptions = await listSubscriptions('all');
        const states = await publicationStates(subscriptions);
        return { listings: subscriptions.map((subscription, index) => ({ subscriptionId: subscription.id, profile: readProfile(subscription.metadata), status: subscription.status, reviewStatus: subscription.metadata.spotlight_review_status || 'pending', hidden: subscription.metadata.spotlight_hidden === 'true', published: states[index] })) };
    }

    async function adminUpdate(body) {
        if (!/^sub_[A-Za-z0-9]+$/.test(body.subscriptionId || '') || typeof body.hidden !== 'boolean') throw new SpotlightError('Choose a valid listing and visibility.');
        const subscription = await subscriptionById(body.subscriptionId);
        if (!isSpotlight(subscription)) throw new SpotlightError('Listing not found.', 404);
        await stripe.subscriptions.update(subscription.id, { metadata: { spotlight_hidden: String(body.hidden) } });
        return { updated: true };
    }

    async function reconcile(subscriptionId) {
        // Event delivery order is irrelevant: always use current Stripe state. Check again
        // after writing so two simultaneous renewal deliveries converge on the newest invoice.
        for (let attempt = 0; attempt < 3; attempt += 1) {
            const subscription = await subscriptionById(subscriptionId);
            if (!validPaidSubscription(subscription, settings)) return;
            const invoiceId = id(subscription.latest_invoice);
            if (subscription.metadata.spotlight_paid_invoice === invoiceId) return;
            await stripe.subscriptions.update(subscription.id, { metadata: { spotlight_paid_invoice: invoiceId } });
        }
        const latest = await subscriptionById(subscriptionId);
        if (validPaidSubscription(latest, settings) && latest.metadata.spotlight_paid_invoice !== id(latest.latest_invoice)) throw new Error('Concurrent subscription change; retry reconciliation');
    }

    async function reconcileAndReview(subscriptionId) {
        const current = await subscriptionById(subscriptionId);
        if (!isSpotlight(current) || current.livemode !== settings.live) return;
        await reconcile(subscriptionId);
        if (settings.moderationReady) await moderation('ingest', { subscriptionId });
    }

    async function webhook(event) {
        if (!WEBHOOK_EVENTS.has(event.type) || event.livemode !== settings.live) return;
        const object = event.data?.object;
        await reconcileCustomBilling(stripe, settings, event, async sub => {
            if (!validPaidSubscription(sub, settings) || sub.metadata.spotlight_approved_profile !== publicProfileHash(readProfile(sub.metadata)) || !settings.moderationReady) return false;
            // Wait for the durable approval checkpoint, not just Stripe metadata.
            // A concurrent moderation worker must finish before changing its price.
            const review = await moderation('ingest', { subscriptionId: sub.id });
            return review.status === 'approved' && review.decision === 'approve';
        });
        if (settings.memberBillingEnabled) {
            const meta = object?.metadata?.selects_extra ? object.metadata : object?.parent?.subscription_details?.metadata;
            if (meta?.selects_extra === 'cerney_selects_extra_v1' && /^sub_[A-Za-z0-9]+$/.test(meta.selects_base || '') && /^[0-9a-f-]{36}$/.test(meta.selects_request || '')) {
                await moderation('member-reconcile', { subscriptionId: meta.selects_base, requestId: meta.selects_request });
                return;
            }
            if (event.type.startsWith('customer.subscription.') && object?.metadata?.spotlight === MARKER) {
                const result = await moderation('member-orders', { subscriptionId: object.id });
                for (const order of result.orders || []) if (order.billing) await moderation('member-reconcile', { subscriptionId: object.id, requestId: order.id });
            }
        }
        if (event.type.startsWith('checkout.session.')) {
            // Fetch the current session. The signed event can be delayed or superseded.
            const session = await stripe.checkout.sessions.retrieve(object.id);
            if (session.mode !== 'subscription' || session.payment_status !== 'paid' || session.metadata?.spotlight !== MARKER || !id(session.subscription)) return;
            await reconcileAndReview(id(session.subscription));
        } else if (event.type.startsWith('invoice.')) {
            const subscriptionId = id(object.parent?.subscription_details?.subscription);
            if (subscriptionId) await reconcileAndReview(subscriptionId);
        } else if (event.type.startsWith('refund.') && object?.metadata?.spotlight === MARKER) {
            const refund = await stripe.refunds.retrieve(object.id);
            if (refund.metadata?.spotlight === MARKER && /^sub_[A-Za-z0-9]+$/.test(refund.metadata.spotlight_subscription_id || '')) await reconcileAndReview(refund.metadata.spotlight_subscription_id);
        } else if (/^sub_[A-Za-z0-9]+$/.test(object?.id || '')) {
            await reconcileAndReview(object.id);
        }
    }

    return { directory, checkout, status, portal, update, memberExtras, adminList, adminUpdate, webhook };
}

module.exports = { API_VERSION, CATEGORIES, COOKIE_NAME, MARKER, PRICE, SpotlightError, WEBHOOK_EVENTS, config, createService, createStripe, ownerSessionId, profileMetadata, publicProfileHash, published, readProfile, safeStripeUrl, sameOrigin, setOwnerCookie, validPaidSubscription, validateProfile };
