'use strict';
(() => {
    const $ = id => document.getElementById(id);
    const fragment = new URLSearchParams(location.hash.slice(1));
    const token = fragment.get('token') || '';
    const suggested = fragment.get('action');
    // Keep the credential in memory, away from history, referrers, and server logs.
    history.replaceState(null, '', location.pathname);
    // A second emailed application can open in this same tab. Reload its new
    // fragment so the previous application's token and decision form are cleared.
    window.addEventListener('hashchange', () => { if (location.hash) location.reload(); });
    let state = null;
    let busy = false;
    let decisionNeedsRefresh = false;
    let refreshTimer;
    const form = $('decisionForm');
    const text = value => typeof value === 'string' ? value : '';
    function link(value) {
        try { const u = new URL(value); return u.protocol === 'https:' && u.hostname.includes('.') && !u.username && !u.password && !u.port && !u.hostname.endsWith('.local') && !/^[\d.]+$/.test(u.hostname) ? u.href : ''; } catch { return ''; }
    }
    function notice(message, error = false) { $('notice').textContent = message; $('notice').classList.toggle('error', error); }
    function selected() { return form.elements.decision.value; }
    function updateChoice() {
        const decline = selected() === 'decline';
        $('reasonField').hidden = !decline; $('reason').required = decline;
        $('confirmed').checked = false;
        $('submitDecision').textContent = decline ? 'Confirm decline & refund payment' : selected() === 'approve' ? 'Confirm approval & publish' : 'Confirm decision';
        $('confirmationText').textContent = decline ? 'I confirm this decline, cancellation, and full initial-payment refund. My reason will be emailed to the applicant.' : 'I have reviewed this business and approve this profile for publication.';
    }
    async function request(payload) {
        const response = await fetch('/api/spotlight-review', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ ...payload, token }), signal: AbortSignal.timeout(30000) });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data) throw new Error(text(data?.error) || 'Review is temporarily unavailable. Refresh the status before trying again.');
        return data;
    }
    function render(data) {
        state = data;
        const profile = data.business || {};
        $('application').hidden = false;
        $('businessName').textContent = text(profile.businessName);
        let commercial = document.getElementById('commercialDraft');
        if (!commercial) { commercial = document.createElement('section'); commercial.id = 'commercialDraft'; $('application').prepend(commercial); }
        commercial.replaceChildren(); commercial.hidden = !data.commercialDraft;
        if (data.commercialDraft) {
            const draft = data.commercialDraft;
            const title = document.createElement('h2'); title.textContent = 'Private custom billing draft';
            const summary = document.createElement('p'); summary.textContent = '$150 initial balance, then one $250 monthly bill. ' + text(draft.status);
            const terms = document.createElement('p'); terms.textContent = text(draft.terms);
            const invoice = document.createElement('a'); invoice.textContent = 'Review draft in Stripe';
            const invoiceUrl = link(draft.invoiceUrl);
            if (invoiceUrl && new URL(invoiceUrl).origin === 'https://dashboard.stripe.com') { invoice.href = invoiceUrl; invoice.target = '_blank'; invoice.rel = 'noopener noreferrer'; }
            commercial.append(title, summary, terms, invoice);
        }

        $('businessCategory').textContent = text(profile.category) + (data.specialty ? ' · Requested exclusive specialty: ' + data.specialty : '');
        $('businessCity').textContent = text(profile.city);
        $('businessDescription').textContent = text(profile.description);
        $('customerEmail').textContent = text(data.customerEmail);
        $('businessAddress').textContent = text(profile.address); $('addressRow').hidden = !profile.address;
        $('businessPhone').textContent = text(profile.phone); $('phoneRow').hidden = !profile.phone;
        const socials = window.CerneySelectsSocialLinks(profile, { labels: true });
        $('businessSocials').replaceChildren(...(socials ? [socials] : []));
        $('socialsRow').hidden = !socials;
        const url = link(profile.website); $('businessWebsite').textContent = url || 'No valid website';
        if (url) $('businessWebsite').href = url; else $('businessWebsite').removeAttribute('href');
        const initials = text(profile.businessName).split(/\s+/).slice(0,2).map(w => Array.from(w)[0] || '').join('').toUpperCase();
        $('businessMark').textContent = initials;
        const logo = link(profile.logoUrl);
        if (logo) { const img = document.createElement('img'); img.alt = ''; img.referrerPolicy = 'no-referrer'; img.src = logo; img.addEventListener('error', () => { $('businessMark').textContent = initials; }, { once: true }); $('businessMark').replaceChildren(img); }
        const banner = data.banner || {};
        const bannerImage = link(banner.url);
        const ready = banner.status === 'ready' && bannerImage;
        $('bannerPreview').hidden = !ready;
        $('bannerChoice').hidden = !ready || !data.decisionAllowed;
        $('bannerStatus').textContent = ready ? 'Check that this banner image is appropriate before including it.' : 'No suitable website banner is available. The listing can use its standard logo background.';
        $('bannerSource').hidden = !ready || !link(banner.sourceUrl);
        if (ready) {
            $('bannerImage').onerror = () => {
                $('bannerPreview').hidden = true;
                $('bannerChoice').hidden = true;
                $('useBanner').checked = false;
                $('bannerStatus').textContent = 'The banner preview could not load. You can approve the listing with its standard logo background.';
            };
            $('bannerImage').src = bannerImage;
            $('bannerSource').href = link(banner.sourceUrl) || profile.website;
            $('bannerLogo').replaceChildren($('businessMark').cloneNode(true));
            $('bannerLogo').firstElementChild.removeAttribute('id');
            $('useBanner').checked = data.decisionAllowed ? true : data.bannerIncluded === true;
        } else $('bannerImage').removeAttribute('src');
        $('paidAmount').textContent = new Intl.NumberFormat('en-US', { style: 'currency', currency: data.currency || 'usd' }).format(Number(data.paidAmount || 0) / 100);
        const due = new Date(data.reviewDueAt);
        $('reviewDue').textContent = Number.isNaN(due.getTime()) ? '' : `Review by ${new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles', timeZoneName: 'short' }).format(due)}`;
        const labels = { pending: 'Awaiting your review', approving: 'Approval processing', approved: 'Approved', declining: 'Decline processing', declined: 'Declined', needs_attention: 'Needs attention' };
        $('reviewStatus').textContent = labels[data.status] || 'Checking status';
        const report = data.exclusivity;
        if (report) {
            const matches = report.partners.filter(partner => partner.possibleMatch);
            $('partnershipTitle').textContent = matches.length ? 'Possible overlap with an exclusive partner' : 'Exclusive partnerships to check';
            $('partnershipReview').classList.toggle('possible-overlap', matches.length > 0 || report.incomplete);
            $('partnershipNote').textContent = [
                matches.length ? 'Double-check the services below before approving this application.' : 'Compare the applicant’s services with these reserved specialties before approving.',
                report.incomplete ? 'Live specialty reservations could not be loaded. Refresh or verify them manually.' : '',
            ].filter(Boolean).join(' ');
            const ordered = [...matches, ...report.partners.filter(partner => !partner.possibleMatch)];
            $('partnershipList').replaceChildren(...ordered.map(partner => {
                const item = document.createElement('li');
                const name = document.createElement(partner.possibleMatch ? 'strong' : 'span');
                name.textContent = partner.holder + ' · ' + partner.specialty;
                item.append(name);
                return item;
            }));
        }
        $('partnershipReview').hidden = !report;
        form.hidden = data.decisionAllowed !== true;
        let summary = '';
        if (data.status === 'approved') summary = 'Approved. This reviewed profile is eligible for the directory while its subscription remains paid and active. The applicant’s confirmation email is queued or sent.';
        else if (data.status === 'approving') summary = 'Your approval has been saved. Publication and the confirmation email are being processed. Do not submit a different decision.';
        else if (['declining', 'declined'].includes(data.status)) summary = `Decline saved. ${data.refundStatus === 'succeeded' ? 'The full initial-payment refund has been issued and future billing is canceled. Your reason is included in the applicant’s email.' : data.refundNeedsAttention ? 'The refund needs your attention in Stripe. Check the owner notification email for instructions. Future billing is canceled; the applicant’s refund confirmation waits for Stripe to confirm success.' : 'Cancellation and the full initial-payment refund are being processed. We send the refund confirmation once Stripe confirms it succeeded.'}${data.reason ? `\n\nYour reason: ${data.reason}` : ''}`;
        else if (data.status === 'needs_attention') summary = 'Automatic processing has stopped for this application. A listing or payment change may already have completed. Check the recorded decision, the directory, and Stripe before taking further action. Do not issue a separate refund without checking the existing payment.';
        $('decisionSummary').textContent = summary; $('decisionSummary').hidden = !summary;
        notice(data.specialtyConflict && data.status === 'pending' ? 'That specialty already has a partner. Decline this application to issue the full refund.' : data.decisionAllowed ? 'Payment received. The business is hidden until you approve it.' : 'Your latest review status is shown below.');
        clearTimeout(refreshTimer);
        if (['approving', 'declining'].includes(data.status)) refreshTimer = setTimeout(load, 10000);
    }
    async function load() {
        if (busy) return;
        busy = true; $('refresh').disabled = true;
        try { render(await request({ op: 'review' })); decisionNeedsRefresh = false; } catch (error) { notice(error.message, true); }
        finally { busy = false; $('refresh').disabled = false; $('submitDecision').disabled = decisionNeedsRefresh; }
    }
    form.addEventListener('change', e => { if (e.target.name === 'decision') updateChoice(); });
    form.addEventListener('submit', async e => {
        e.preventDefault();
        if (busy || decisionNeedsRefresh || !state?.decisionAllowed || !$('confirmed').checked || !form.reportValidity()) return;
        const decision = selected(); const reason = $('reason').value.trim();
        if (decision === 'decline' && (!reason || /[\u0000-\u001f\u007f<>]/.test(reason))) { notice('Enter a plain-text decline reason without line breaks or markup.', true); return; }
        busy = true; $('submitDecision').disabled = true; $('refresh').disabled = true;
        notice('Saving your decision. Please wait…');
        try { render(await request({ op: 'decide', decision, reason: decision === 'decline' ? reason : '', confirmed: true, ...(state.banner?.status === 'ready' ? { useBanner: $('useBanner').checked, bannerVersion: state.banner.version } : {}) })); }
        catch (error) { decisionNeedsRefresh = true; $('confirmed').checked = false; notice(`${error.message} Your decision may already have been saved; refresh the status before trying again.`, true); }
        finally { busy = false; $('submitDecision').disabled = decisionNeedsRefresh; $('refresh').disabled = false; }
    });
    $('refresh').addEventListener('click', load);
    if (['approve', 'decline'].includes(suggested)) { form.elements.decision.value = suggested; updateChoice(); }
    if (token.length < 30 || token.length > 2000) { notice('Open the secure review link in your Cerney Selects email. If you refreshed this page, reopen that original link.', true); return; }
    $('refresh').hidden = false;
    load();
})();
