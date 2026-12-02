'use strict';

const { createHash } = require('node:crypto');

// Public Stripe catalog identifier, verified on the Cerney Selects live account.
const LIVE_PRICE = 'price_1UiKeyPiCHIUlVvnLPdUdoET';
const specialties = [
    'Acupuncture', 'Auto detailing', 'Auto repair', 'Bail bonds', 'Bakery', 'Barbershop',
    'Boutique retail', 'Carpet cleaning', 'Catering', 'Coffee shop', 'Commercial cleaning',
    'Criminal defense', 'Dentistry', 'Electrical services', 'Event planning', 'Event rentals',
    'Fitness studio', 'Floral design', 'Flooring', 'Hair salon', 'Heating and air conditioning',
    'Jewelry', 'Junk removal', 'Landscaping', 'Massage therapy', 'Painting', 'Pest control',
    'Pet grooming', 'Photography', 'Plumbing', 'Real estate brokerage', 'Restaurant',
    'Roofing', 'Tattoo studio', 'Tree care', 'Veterinary care',
];
// Exact approved specialty labels give all applicants the same reservation key.
// Personal injury and construction already have negotiated partners.
const keyFor = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
async function claimSpecialty(slots, snapshot, subscriptionEnded) {
    const specialty = snapshot.specialty;
    if (!specialties.includes(specialty)) throw new Error('Invalid exclusive specialty.');
    const id = 'sub_' + createHash('sha256').update('monterey-county:' + keyFor(specialty)).digest('hex');
    const owner = snapshot.subscriptionId;
    if (await slots.create(id, { id, revision: 0, specialty, owner, state: 'active' })) return true;
    for (let attempt = 0; attempt < 6; attempt++) {
        const existing = await slots.read(id);
        if (existing.owner === owner) return true;
        if (existing.owner && (!/^sub_[a-zA-Z0-9]+$/.test(existing.owner) || !await subscriptionEnded(existing.owner))) return false;
        if (await slots.compareAndSwap(id, existing.revision, { ...existing, owner, specialty, state: 'active', revision: existing.revision + 1 })) return true;
    }
    throw new Error('Specialty availability changed. Retry the review.');
}
module.exports = { LIVE_PRICE, specialties, claimSpecialty };
