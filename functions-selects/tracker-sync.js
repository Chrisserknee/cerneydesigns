'use strict';

const assert = require('node:assert/strict');
const { snapshot } = require('./tracker-source');
const { plan } = require('./tracker-plan');

const sheet = 'https://sheets.googleapis.com/v4/spreadsheets/1C9mqMn8zbD0LgJHKJyl_BFwsx__DEZk14zRJl-l4_TY';
const writer = 'selects-sheet-writer@tip-line-8c2d7.iam.gserviceaccount.com';

async function json(url, options) {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error('Tracker request to ' + new URL(url).hostname + ' failed: ' + response.status);
    return response.json();
}

async function sync(key, bucket) {
    const source = await snapshot(key, bucket);
    const runtime = await json('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', { headers: { 'Metadata-Flavor': 'Google' } });
    const writerToken = await json('https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' + writer + ':generateAccessToken', {
        method: 'POST', headers: { Authorization: 'Bearer ' + runtime.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: ['https://www.googleapis.com/auth/spreadsheets'], lifetime: '600s' }),
    });
    const headers = { Authorization: 'Bearer ' + writerToken.accessToken, 'Content-Type': 'application/json' };
    const { sheets } = await json(sheet + '?fields=sheets(properties(sheetId,title,gridProperties(rowCount)))', { headers });
    const audit = sheets.find(s => s.properties.title === 'Listing audit').properties;
    const home = sheets.find(s => s.properties.title === 'Before approval').properties;
    async function read() {
        const query = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE' });
        query.append('ranges', "'Listing audit'!A:Q");
        query.append('ranges', "'Before approval'!A20:B20");
        const data = await json(sheet + '/values:batchGet?' + query, { headers });
        return data.valueRanges.map(r => r.values);
    }
    const original = await read();
    const [grid, stamp] = original;
    const requests = plan({ snapshot: source, grid, sheetId: audit.sheetId, homeId: home.sheetId, homeLabel: stamp[0][0] });
    const needed = Math.max(audit.gridProperties.rowCount, ...requests.map(r => r.copyPaste?.destination.endRowIndex || 0));
    if (needed > audit.gridProperties.rowCount) requests.unshift({ appendDimension: { sheetId: audit.sheetId, dimension: 'ROWS', length: needed - audit.gridProperties.rowCount } });
    assert.deepEqual(await read(), original, 'Tracker changed during sync; retrying');
    await json(sheet + ':batchUpdate', { method: 'POST', headers, body: JSON.stringify({ requests }) });
    const [updated, checked] = await read();
    const remaining = plan({ snapshot: source, grid: updated, sheetId: audit.sheetId, homeId: home.sheetId, homeLabel: checked[0][0] });
    assert.equal(remaining.length, 1, 'Tracker rows did not reconcile');
    assert.equal(checked[0][1], source.checked, 'Tracker timestamp did not reconcile');
    console.info('Membership tracker verified', { listings: source.rows.length, checked: source.checked });
}
module.exports = { sync };
