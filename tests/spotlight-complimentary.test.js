'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { complimentaryListings } = require('../api/_lib/spotlight-complimentary');
const { createService, validateProfile } = require('../api/_lib/spotlight');
const approved = require('../api/_lib/spotlight-complimentary.json');
const live = { live: true, publicDirectory: true };

test('explicitly approved complimentary listing publishes without billing calls or private metadata', async () => {
    const forbiddenBilling = new Proxy({}, { get() { throw new Error('Complimentary spot must not call Stripe'); } });
    const directory = await createService(forbiddenBilling, live).directory();
    assert.deepEqual(directory.listings.map(({ id }) => id).sort(), approved.map(({ id }) => id).sort());
    const listing = directory.listings.find(({ id }) => id === 'complimentary-underground-forrest');
    assert.equal(listing.businessName, 'The Underground Forrest');
    assert.equal(listing.website, 'https://theundergroundforrest.square.site/');
    assert.equal(listing.instagramUrl, 'https://www.instagram.com/theundergroundforrest_/');
    assert.equal(listing.phone, '');
    for (const profile of directory.listings) {
        for (const field of ['approvalNote', 'billing', 'approvedAt', 'status', 'email', 'membershipBadge']) assert.equal(profile[field], undefined);
    }
});

test('complimentary records require explicit approval, active visibility and production launch', () => {
    for (const settings of [{ live: false, publicDirectory: true }, { live: true, publicDirectory: false }]) {
        assert.deepEqual(complimentaryListings(settings, validateProfile), []);
    }
    for (const changes of [{ status: 'pending' }, { status: 'inactive' }, { hidden: true }, { billing: 'paid' }]) {
        assert.deepEqual(complimentaryListings(live, validateProfile, [], [{ ...approved[0], ...changes }]), []);
    }
    assert.throws(() => complimentaryListings(live, validateProfile, [], [{ ...approved[0], profile: { ...approved[0].profile, website: 'javascript:alert(1)' } }]));
});

test('a later paid listing for the same business replaces the complimentary entry without duplication', () => {
    for (const { id, profile } of approved) {
        for (const paid of [{ website: profile.website }, { instagramUrl: profile.instagramUrl }]) {
            const ids = complimentaryListings(live, validateProfile, [paid]).map(listing => listing.id);
            assert.deepEqual(ids, approved.map(record => record.id).filter(other => other !== id));
        }
    }
    assert.equal(complimentaryListings(live, validateProfile, [{ website: 'https://other.example/' }]).length, approved.length);
});
