const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const destination = path.join(root, 'functions-selects', '_shared');
fs.mkdirSync(destination, { recursive: true });
for (const file of ['exclusive-membership.js', 'storage.js', 'gateway.js', 'logos-gateway.js', 'logos.js', 'moderation.js', 'review-window.js', 'providers.js', 'emails.js', 'member-extras.js', 'member-billing.js', 'member-billing-provider.js', 'banner-url.js', 'website-banners.js', 'social-links.js']) {
    fs.copyFileSync(path.join(root, 'functions-spotlight', file), path.join(destination, file));
}
fs.copyFileSync(path.join(root, 'localspotlight/categories.js'), path.join(destination, 'categories.js'));
console.log('Prepared shared Cerney Selects workflow sources.');
