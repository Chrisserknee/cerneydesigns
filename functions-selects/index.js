'use strict';
const { initializeApp, getApps } = require('firebase-admin/app');
const { getStorage } = require('firebase-admin/storage');
const { onRequest } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { defineSecret, defineString, defineBoolean } = require('firebase-functions/params');
const { createStore } = require('./_shared/storage');
const { createGateway } = require('./_shared/gateway');
const { createLogoGateway } = require('./_shared/logos-gateway');
const { createLogoService } = require('./_shared/logos');
if (!getApps().length) initializeApp();
const resendKey = defineSecret('SPONSORSHIP_RESEND_API_KEY');
const options = { region: 'us-west1', memory: '512MiB', timeoutSeconds: 120, maxInstances: 3, concurrency: 2 };

// Production has its own credentials, signing keys and storage namespace. Keep
// the existing sandbox endpoints and records isolated for release testing.
const liveProxy = defineSecret('CERNEYSELECTS_MODERATION_PROXY_SECRET');
const liveReview = defineSecret('CERNEYSELECTS_REVIEW_SECRET');
const liveStripe = defineSecret('CERNEYSELECTS_STRIPE_SECRET_KEY');
const livePrice = defineString('CERNEYSELECTS_PRICE_ID', { default: '' });
const featuredMembershipPrice = defineString('CERNEYSELECTS_FEATURED_MEMBERSHIP_PRICE_ID', { default: '' });
const liveEmail = defineBoolean('CERNEYSELECTS_EMAIL_ENABLED', { default: false });
const liveBilling = defineBoolean('CERNEYSELECTS_MEMBER_BILLING_ENABLED', { default: false });
const featuredPrice = defineString('CERNEYSELECTS_FEATURED_PRICE_ID', { default: '' });
const mustachePrice = defineString('CERNEYSELECTS_MUSTACHE_PRICE_ID', { default: '' });
const setupPrice = defineString('CERNEYSELECTS_SETUP_PRICE_ID', { default: '' });
const liveSecrets = [liveReview, liveStripe, resendKey];

function liveSettings() {
    return {
        live: true, exclusivePriceId: require('./_shared/exclusive-membership').LIVE_PRICE, stripeKey: liveStripe.value(), priceId: livePrice.value(), featuredMembershipPriceId: featuredMembershipPrice.value(),
        siteUrl: 'https://cerneyselects.com', reviewSecret: liveReview.value(),
        resendKey: resendKey.value(), emailEnabled: liveEmail.value(),
        ownerEmail: 'cerneymedia@gmail.com', billingEnabled: liveBilling.value(),
    };
}
function liveModeration() {
    const settings = liveSettings();
    const store = createStore({ bucket: getStorage().bucket('tip-line-8c2d7.firebasestorage.app'), prefix: '_spotlight/v1/live/applications/' });
    const { createModeration } = require('./_shared/moderation');
    const { createProviders } = require('./_shared/providers');
    const { createWebsiteBanners } = require('./_shared/website-banners');
    const banners = createWebsiteBanners({ bucket: getStorage().bucket('tip-line-8c2d7.firebasestorage.app'), live: true });
    const slots = createStore({ bucket: getStorage().bucket('tip-line-8c2d7.firebasestorage.app'), prefix: '_spotlight/v1/live/member-slots/' });
    return createModeration({ slots, store, settings, banners, providers: createProviders({ settings }) });
}
function liveMemberExtras() {
    const settings = { ...liveSettings(), featuredPriceId: featuredPrice.value(), mustachePriceId: mustachePrice.value(), setupPriceId: setupPrice.value() };
    const { createMemberExtras } = require('./_shared/member-extras');
    const { createProviders } = require('./_shared/providers');
    const store = createStore({ bucket: getStorage().bucket('tip-line-8c2d7.firebasestorage.app'), prefix: '_spotlight/v1/live/member-extras/' });
    const { createMemberBilling } = require('./_shared/member-billing');
    const { createBillingProvider } = require('./_shared/member-billing-provider');
    const slots = createStore({ bucket: getStorage().bucket('tip-line-8c2d7.firebasestorage.app'), prefix: '_spotlight/v1/live/member-slots/' });
    const billing = createMemberBilling({ store, slots, settings, payments: createBillingProvider({ settings }) });
    return createMemberExtras({ store, settings, billing, providers: createProviders({ settings }) });
}

exports.cerneySelectsModerationApi = onRequest({ ...options, secrets: [liveProxy, ...liveSecrets] }, createGateway({ getSecret: () => liveProxy.value(), makeModeration: liveModeration, makeMemberExtras: liveMemberExtras, makeCommunity: communityService }));
exports.retryCerneySelectsModeration = onSchedule({ ...options, schedule: 'every 5 minutes', secrets: liveSecrets, retryCount: 0 }, async () => {
    try { await liveModeration().retry(); await liveMemberExtras().retry(); }
    catch { console.error('Cerney Selects moderation retry needs attention.'); throw new Error('Moderation retry failed.'); }
});
exports.cerneySelectsLogoApi = onRequest({
    region: 'us-west1', memory: '512MiB', timeoutSeconds: 60, maxInstances: 2, concurrency: 1,
    secrets: [liveProxy],
}, createLogoGateway({
    getSecret: () => liveProxy.value(),
    makeLogos: () => createLogoService({ bucket: getStorage().bucket('tip-line-8c2d7.firebasestorage.app'), live: true }),
}));

// Separate opt-in from the ordinary $250 Featured business price and subscriptions.
const communityEnabled=defineBoolean('SELECTS_COMMUNITY',{default:false});
const nonprofitCheckout=defineBoolean('SELECTS_NONPROFIT_CHECKOUT',{default:false});
const communityPrice=defineString('SELECTS_NONPROFIT_PRICE_ID',{default:'price_1UnV9yPiCHIUlVvnSycYjfjq'});
function communityService(){
    if(!communityEnabled.value())throw new Error('Community release disabled');
    const nonprofitPrice=communityPrice.value();
    if(nonprofitPrice && (!/^price_[A-Za-z0-9]+$/.test(nonprofitPrice) || [livePrice.value(),featuredMembershipPrice.value(),featuredPrice.value(),mustachePrice.value(),setupPrice.value()].includes(nonprofitPrice)))
        throw new Error('Configure the dedicated nonprofit price before release');
    const {service,bucketStore}=require('./community');
    const {stripeBilling}=require('./community-billing');
    const {FROM,OWNER}=require('./_shared/emails');
    const stripe=new (require('stripe-community'))(liveStripe.value(),{apiVersion:'2026-11-18.endive',timeout:10000});
    const {goodInvoice,goodIntent}=require('./_shared/member-billing-provider').createBillingProvider({settings:liveSettings(),stripe});
    async function mail(to,key,subject,text){
        if(!liveEmail.value())throw new Error('Notifications disabled');
        const res=await fetch('https://api.resend.com/emails',{method:'POST',
            headers:{Authorization:'Bearer '+resendKey.value(),'Content-Type':'application/json','Idempotency-Key':key},
            body:JSON.stringify({from:FROM,to:[to],subject,text}),signal:AbortSignal.timeout(8000)});
        if(!res.ok)throw new Error('Community notification failed');
    }
    const {flyerStore,eventBilling}=require('./event-promotion');
    return service({
        flyers:flyerStore(getStorage().bucket('tip-line-8c2d7.firebasestorage.app')),
        eventBilling:eventBilling(stripe,true,goodIntent),
        remind: (row,due)=>mail(OWNER,(due?'post-due-':'post-planned-')+row.id,
            (due?'Instagram feed post due • ':'Paid event • ')+row.name,
            'One paid Instagram feed post on '+row.postDate+' Pacific. Event date '+row.date+'.\nDownload the organizer’s flyer, review the caption and mark the post complete at https://cerneyselects.com/#community-review'),
        store:bucketStore(getStorage().bucket('tip-line-8c2d7.firebasestorage.app')),
        allowCheckout:nonprofitCheckout.value(),
        billing:nonprofitPrice ? stripeBilling(stripe,nonprofitPrice,true,goodInvoice) : null,
        notify: row=>mail(OWNER,'review-'+row.id,'Cerney Selects '+row.kind+' awaiting review',
            row.name+(row.kind==='event'?'\nRequested Instagram feed post: '+row.postDate+' PT. Event: '+row.date+' PT. One-time $250.':'')+'\nReview this submission at https://cerneyselects.com/#community-review'),
        inviteRenewal: row=>mail(row.email,'renewal-'+row.id,'Would you like to renew your Cerney Selects partnership?',
            'Hi '+row.name+' team,\n\nThank you for spending the year with us! Your 12 monthly payments are complete. Your partnership has ended and will not renew automatically. We’d love to welcome you back. To apply for another year at $250 per month ($3,000 total), please submit a new application at https://cerneyselects.com/#nonprofits. We’ll confirm availability before any new payment.\n\nCerney Media Team')
    });
}
exports.syncSelectsCommunity=onSchedule({...options,schedule:'every 30 minutes',secrets:liveSecrets,retryCount:0},async()=>{
    if(communityEnabled.value())await communityService().reconcile();
});
