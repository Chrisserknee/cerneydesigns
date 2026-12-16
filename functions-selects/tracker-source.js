'use strict';
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');
const Stripe = require('stripe');

const groups = require('./_shared/categories');
const stamp = (ms) => new Intl.DateTimeFormat('en-US', {dateStyle:'medium', timeStyle:'short', timeZone:'America/Los_Angeles'}).format(ms);
async function get(url, options = {}) {
  const r = await fetch(url, {...options, signal:AbortSignal.timeout(20000)});
  if (!r.ok) throw Error('Read failed: ' + new URL(url).hostname + ' HTTP ' + r.status);
  return r.json();
}
async function snapshot(key, bucket) {
  assert(/^(rk|sk)_live_/.test(key));
  const stripe = new Stripe(key, {timeout:16000,maxNetworkRetries:1});
  const [site, subs] = await Promise.all([
    get('https://cerneyselects.com/api/spotlight'),
    stripe.subscriptions.list({status:'all',limit:100}).autoPagingToArray({limit:10000}),
  ]);
  assert(Array.isArray(site.listings) && site.listings.length, 'Empty directory response; no update');
  assert(subs.length < 10000 && subs.some(s=>s.metadata.spotlight==='local_spotlight_v1'), 'Incomplete billing response');
  const live = new Map(site.listings.map(x=>[x.id,x]));
  assert.equal(live.size,site.listings.length);
  const rows = [];
  for (const s of subs.filter(s=>s.metadata.spotlight==='local_spotlight_v1')) {
    const m=s.metadata, id=createHash('sha256').update('spotlight:'+s.id).digest('hex').slice(0,20);
    const p=live.get(id);
    live.delete(id);
    const review=m.spotlight_review_status||'pending';
    let mod=null;
    if(!p && !['approved','declined','rejected'].includes(review) && s.status!=='canceled') {
      const [file] = await bucket.file('_spotlight/v1/live/applications/'+s.id+'.json').download();
      mod = JSON.parse(file);
    }
    const state=mod?.status||review;
    let status='Offline / review';
    if(p) status='Live';
    else if(s.status==='canceled') status='Canceled / offline';
    else if(['past_due','unpaid'].includes(s.status)) status='Past due / offline';
    else if(state==='needs_attention') status='Payment review hold';
    else if(state==='pending') status='Pending review';
    else if(['declined','rejected'].includes(state)) status='Declined / offline';
    const prepaid=m.spotlight_partnership==='dunnion-three-month-202611' && !!s.pause_collection;
    const items=s.items.data;
    assert(!s.items.has_more && items.every(i=>i.price.currency==='usd' && Number.isFinite(i.price.unit_amount) && i.price.recurring?.interval==='month' && i.price.recurring.interval_count===1),'Unexpected price, review before updating');
    const rate=prepaid?500:items.reduce((a,i)=>a+i.price.unit_amount*(i.quantity??1),0)/100;
    const plan=prepaid?'Exclusive · prepaid':({100:'Standard',250:'Featured',1000:'Exclusive'})[rate]||'Custom';
    let billing=s.status==='active'?'Active':s.status.replaceAll('_',' ');
    if(s.status==='canceled')billing='Canceled';
    else if(s.pause_collection)billing=prepaid?'$1,500 prepaid / base paused':'Renewals paused';
    else if(s.cancel_at_period_end||s.cancel_at)billing='Cancellation scheduled';
    else if(s.status==='past_due')billing='Past due';
    const badge=!p?'Offline':p.membershipBadge==='exclusive-specialty'?'Exclusive '+(p.exclusiveSpecialty||'Partner'):p.id==='44400b425cc8748c860f'&&p.membershipBadge==='featured-partner'?'Exclusive Personal Injury Firm':p.membershipBadge==='exclusive-construction'?'Exclusive Construction Partner':p.membershipBadge==='featured-partner'?'Featured Partner':'None';
    rows.push({id,name:p?.businessName||m.business_name,url:p?.website||m.website||'',status,category:groups.display(p?.category||m.category||''),plan,rate,billing,badge,due:mod?.reviewDueAt&&['Pending review','Payment review hold'].includes(status)?stamp(mod.reviewDueAt):'',logo:p?(p.logoUrl?'Present':'Missing'):'Offline',banner:p?(p.bannerUrl?'Present':'Missing'):'Offline'});
  }
  for(const p of live.values()){
    assert(p.listingType==='complimentary','Unmatched paid listing; no update');
    rows.push({id:p.id,name:p.businessName,url:p.website||'',status:'Live',category:groups.display(p.category),plan:'Complimentary',rate:0,billing:'Complimentary',badge:'None',due:'',logo:p.logoUrl?'Present':'Missing',banner:p.bannerUrl?'Present':'Missing'});
  }
  assert(rows.every(r=>r.id&&r.name)&&new Set(rows.map(r=>r.id)).size===rows.length);
  return {checked:stamp(Date.now())+' PT',rows};
}
module.exports = {snapshot};
