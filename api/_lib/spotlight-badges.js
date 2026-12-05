'use strict';
const { billingTerms } = require('./spotlight-custom-plans');
// Only call after canonical paid/approved publication checks. No customer-entered
// profile field or metadata label can grant a badge or an exclusivity claim.
function membershipBadge(subscription, settings) {
    const { amount } = billingTerms(subscription, settings);
    if (amount === 100000) return 'exclusive-specialty';
    return amount >= 25000 ? 'featured-partner' : '';
}
module.exports = { membershipBadge };
