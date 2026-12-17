'use strict';
const { sendJson, parseBody, bodyIsTooLarge } = require('./http');
const { isAuthenticated } = require('./admin-auth');
const { callModeration, moderationConfig } = require('./spotlight-moderation');
const { createHmac } = require('node:crypto');
const hosts = ['cerneyselects.com', 'www.cerneyselects.com'];
module.exports = async function community(req, res) {
    const host = req.headers.host;
    if (
        !hosts.includes(host) ||
        process.env.VERCEL_ENV !== 'production' ||
        process.env.SELECTS_COMMUNITY !== 'true'
    )
        return sendJson(res, 404, { error: 'Not available.' });
    if (req.method === 'GET') {
        try {
            return sendJson(
                res,
                200,
                await callModeration('community', { action: 'read' }),
                'public, max-age=0, s-maxage=60',
            );
        } catch {
            return sendJson(res, 503, { error: 'Community listings unavailable.' });
        }
    }
    if (
        req.method !== 'POST' ||
        req.headers.origin !== 'https://' + host ||
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')
    )
        return sendJson(res, 403, { error: 'Please use the form on Cerney Selects.' });
    let b;
    try {
        b = parseBody(req);
    } catch {}
    if (
        !b ||
        typeof b.action !== 'string' ||
        bodyIsTooLarge(req, 9000) ||
        Buffer.byteLength(JSON.stringify(b)) > 9000
    )
        return sendJson(res, 400, { error: 'Check your request.' });
    if (b.action === 'stripe-event') return sendJson(res, 403, { error: 'Not available.' });
    if (b.action !== 'apply' && !isAuthenticated(req))
        return sendJson(res, 401, { error: 'Sign in on the business dashboard first.' });
    if (b.action === 'apply') {
        const source = req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress;
        // Limit repeated submissions without storing the original network address.
        b.source = source
            ? createHmac('sha256', moderationConfig().secret)
                  .update(new Date().toISOString().slice(0, 10) + '/' + source)
                  .digest('hex')
            : '';
    }
    try {
        return sendJson(res, 200, await callModeration('community', b));
    } catch (e) {
        return sendJson(res, e.status || 503, {
            error: [400, 409].includes(e.status) ? e.message : 'Unable to process this request. Please try again.',
        });
    }
};
