(() => {
    'use strict';
    const main = document.querySelector('#main');
    const endpoint = '/api/spotlight?handler=community';
    const esc = (s) =>
        String(s ?? '').replace(
            /[&<>"']/g,
            (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
        );
    const month = (m) =>
        new Date(m + '-01T12:00:00Z').toLocaleDateString('en-US', {
            month: 'long',
            year: 'numeric',
            timeZone: 'UTC',
        });
    const icons = [
        'M4 11v10h16V11M2 8l2-5h16l2 5a2.5 2.5 0 01-5 0 2.5 2.5 0 01-5 0 2.5 2.5 0 01-5 0 2.5 2.5 0 01-5 0M9 21v-7h6v7',
        'M12 21 4 13C-3 6 6-1 12 6c6-7 15 0 8 7Z',
        'M3 5h18v16H3zM7 3v5m10-5v5M3 10h18M7 14h1m4 0h1m4 0h1M7 17h1m4 0h1',
    ];
    const tabs = ['businesses', 'nonprofits', 'events'];
    const labels = ['Discover Local Businesses', 'Support Local Nonprofits', 'Community Events'];
    const title = document.title;
    let data,
        section,
        dialog,
        nav,
        version = 0;
    async function request(body) {
        const res = await fetch(
            endpoint,
            body
                ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
                : {},
        );
        const result = await res.json();
        if (!res.ok) throw Error(result.error || 'Please try again later.');
        return result;
    }
    const outbound = (url, label, style = '') =>
        url
            ? `<a class="cm-button ${style}" href="${esc(url)}" rel="sponsored noopener noreferrer" target="_blank">${label}${label.startsWith('Donate') ? '' : ' ↗'}</a>`
            : '';
    const text = (name, label, max, type = 'text', optional = false) =>
        `<label>${label}<input type="${type}" name="${name}" maxlength="${max}" ${optional ? '' : 'required'} ${type === 'url' ? 'placeholder="https://"' : ''}></label>`;
    const dateLabel = (d) =>
        new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            timeZone: 'UTC',
        });
    const lineIcon = (path) =>
        `<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
    const benefit = (icon, title, copy) =>
        `<div>${lineIcon(icon)}<div><h3>${title}</h3><p>${copy}</p></div></div>`;
    function feature(p) {
        return `<article class="cm-feature" tabindex="-1">
            <div class="cm-art">${p?.photo ? `<img referrerpolicy="no-referrer" fetchpriority="high" src="${esc(p.photo)}" alt="">` : ''}
            <span>${p ? month(p.month).split(' ')[0] + ' featured nonprofit' : 'Nonprofit spotlight'}</span>
            ${p?.video ? `<a class="cm-play" href="${esc(p.video)}" rel="sponsored noopener noreferrer" target="_blank" aria-label="Watch the story of ${esc(p.name)}"><svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 3v18l14-9z"/></svg></a>` : ''}</div>
            <div class="cm-story"><small>${p ? 'Paid partnership · ' + month(p.month) : 'Monthly spotlight'}</small>
            <h2>${p ? esc(p.name) : 'A local story each month'}</h2>
            <p>${p ? esc(p.summary) : 'Meet the people behind a local nonprofit, see their work and find out how to help. Our first partner will appear here.'}</p>
            ${p?.event ? `<a class="cm-upcoming" href="${esc(p.event.website)}" target="_blank" rel="sponsored noopener noreferrer">${lineIcon(icons[2])}<span><strong>Upcoming · ${esc(p.event.name)}</strong>${dateLabel(p.event.date)} · Event details ↗</span></a>` : ''}
            <div class="cm-actions">${outbound(p?.donate, 'Donate ' + lineIcon(icons[1]), 'primary')}${outbound(p?.website, 'Learn more', p?.donate ? '' : 'primary')}</div></div></article>`;
    }
    const terms = `<details class="cm-terms"><summary>Nonprofit partnership terms</summary>
        <p>Request one available month for a dedicated video about your organization. We review the application and confirm the month before sending a payment link. Submitting a request is free.</p>
        <p>After you authorize your card, we bill $250 USD monthly for one year. The 12 payments total $3,000. The directory listing begins after the first successful payment and stays visible while paid. Missing payments can interrupt visibility.</p>
        <p>After the term ends, we’ll invite you to apply for another year. There is no automatic renewal. For billing changes or cancellation questions, email <a href="mailto:cerneymedia@gmail.com">cerneymedia@gmail.com</a>.</p>
        <p>Paid spotlights are labeled. Partnerships do not influence independent reporting. You authorize Cerney Media to publish the approved materials you provide.</p></details>`;
    function nonprofits(selected) {
        const p = selected || data.partners.find((p) => p.month === data.months[0]);
        const years = [
            ...new Set([...data.months, ...data.partners.map((p) => p.month)].map((m) => m.slice(0, 4))),
        ].sort();
        const year = yearChoice || (data.available[0] || p?.month || data.months[0]).slice(0, 4);
        const cells = Array.from({ length: 12 }, (_, i) => {
            const m = year + '-' + String(i + 1).padStart(2, '0');
            const item = data.partners.find((p) => p.month === m);
            const label = month(m).split(' ')[0];
            const tag = `<span class="cm-tag">${label}</span>`;
            if (item)
                return `<button data-month="${m}" aria-pressed="${p === item}">
                <span class="cm-thumbnail">${item.photo ? `<img loading="lazy" referrerpolicy="no-referrer" src="${esc(item.photo)}" alt="">` : ''}${tag}</span>
                <strong>${esc(item.name)} <i aria-hidden="true">↗</i></strong></button>`;
            if (data.available.includes(m))
                return `<button class="cm-open" data-apply="nonprofit" data-request="${m}"><strong>${label}</strong><span>Request month →</span></button>`;
            return `<div>${label}<span>${m < data.months[0] ? '—' : 'To be announced'}</span></div>`;
        }).join('');
        section.innerHTML = `<header class="cm-hero"><h1>Support Local Nonprofits</h1>
            <p>Meet the people making a difference in Monterey County.</p>
            ${data.available.length ? '<button class="cm-button gold" data-apply="nonprofit">Become a nonprofit partner <span aria-hidden="true">→</span></button>' : '<a class="cm-button gold" href="mailto:cerneymedia@gmail.com?subject=Nonprofit%20waitlist">Ask about openings →</a>'}</header>
            ${new URLSearchParams(location.search).get('setup') === 'received' ? '<p class="cm-receipt">We’ll verify your payment before your listing goes live.</p>' : ''}
            ${feature(p)}
            <section class="cm-benefits" aria-label="How the program works">
            <h2>How the <br>program works</h2>
            ${benefit('M4 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM16 10l6-4v12l-6-4', 'Video spotlight', 'A dedicated story with Chris Cerney.')}
            ${benefit(icons[2], 'One per month', 'Request an open month for review.')}
            ${benefit('M3 9h5l12-5v16L8 15H3zM5 15l1 6h4l-2-6M8 9v6M22 10v4', 'Year-round listing', 'Share events and fundraising links.')}
            ${benefit(icons[1], '$250 a month', '12 monthly payments. $3,000 total.')}
            </section>
            <div class="cm-calendar"><h2>${year} featured partners</h2>${years.map((y) => `<button data-year="${y}" aria-pressed="${year === y}">${y}</button>`).join('')}</div>
            <div class="cm-months">${cells}</div>
            ${terms}
            <p class="cm-fine">One organization is featured each month. Paid partnerships have no influence over Chris Cerney’s independent reporting. Donations go directly through each organization’s website.</p>`;
    }
    function events() {
        section.innerHTML = `<header><h1>Community Events</h1><p>Find local gatherings and fundraisers in Monterey County.</p></header>
            ${
                data.events
                    .map((e) => {
                        const d = new Date(e.date + 'T' + e.time + ':00Z');
                        const format = (options) => d.toLocaleString('en-US', { ...options, timeZone: 'UTC' });
                        return `<article class="cm-event"><time>${format({ month: 'short' })}<strong>${d.getUTCDate()}</strong></time>
                <div><small>${format({ weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' })} · ${format({ hour: 'numeric', minute: '2-digit' })} PT</small>
                <h2>${esc(e.name)}</h2><b>${esc(e.place)}</b><p>${esc(e.summary)}</p>${outbound(e.website, 'Event details')}</div></article>`;
                    })
                    .join('') || '<p class="cm-invite">No upcoming events yet. Check back soon.</p>'
            }
            <div class="cm-invite"><div><h3>Organizing an event?</h3><p>Send the details to Cerney Media for review.</p></div>
            <button class="cm-button gold" data-apply="event">Submit an event →</button></div>`;
    }
    function apply(kind) {
        const org = kind === 'nonprofit';
        dialog.innerHTML = `<form><button type="button" class="cm-close" aria-label="Close">×</button>
            <h2>${org ? 'Nonprofit partnership' : 'Submit an event'}</h2>
            <p>${org ? '$250 monthly for one year ($3,000 total). We’ll confirm your spotlight month and send a secure payment link after approval. No automatic renewal.' : 'Our team reviews every submission before publishing. All times are Pacific.'}</p>
            ${text('name', org ? 'Organization name' : 'Event name', 90)}
            ${text('email', 'Contact email (private)', 200, 'email')}
            ${text('website', org ? 'Organization website' : 'Event link', 500, 'url')}
            ${org ? `<label>Requested spotlight month<select name="requestedMonth" required><option value="">Choose an available month</option>${data.available.map((m) => `<option value="${m}">${month(m)}</option>`).join('')}</select></label><p class="cm-fine">Your request does not reserve the month. We’ll invite you to renew after 12 payments.</p>` : ''}
            ${org ? text('donate', 'Donation link (optional)', 500, 'url', true) : `<div class="cm-dates"><label>Date<input type="date" name="date" required min="${data.today}"></label><label>Start time<input type="time" name="time" required></label></div>${text('place', 'Venue and city', 145)}`}
            <label>${org ? 'What does your organization do?' : 'Event details'}<textarea maxlength="340" name="summary" required rows="3"></textarea></label>
            <input type="text" name="fax" hidden tabindex="-1" autocomplete="off">
            ${org ? terms : ''}
            <label class="cm-agree"><input type="checkbox" name="agree" required>${org ? 'I’m authorized to apply and agree to the nonprofit terms for 12 monthly payments of $250. Billing starts after approval and card setup. Sponsorship does not buy news coverage.' : 'I have permission to submit these details for publication.'}</label>
            <p role="alert"></p><button class="cm-button gold">Send for review →</button></form>`;
        dialog.showModal();
        dialog.querySelector('.cm-close').onclick = () => dialog.close();
        dialog.querySelector('form').onsubmit = async (e) => {
            e.preventDefault();
            const form = e.target;
            const b = Object.fromEntries(new FormData(form));
            e.submitter.disabled = true;
            try {
                await request({ ...b, agree: true, kind, action: 'apply' });
                form.innerHTML =
                    '<h2>Thanks for reaching out!</h2><p>We received your submission. Our team will review it before anything goes live.</p><button class="cm-button primary" type="button">Done</button>';
                form.querySelector('button').onclick = () => dialog.close();
                form.querySelector('button').focus();
            } catch (err) {
                form.querySelector('[role=alert]').textContent = err.message;
                e.submitter.disabled = false;
            }
        };
    }
    let yearChoice;
    function reviews({ rows, months, today }) {
        const reserved = rows.filter((x) => x.month && !['canceled', 'declined'].includes(x.status));
        section.innerHTML = `<h1>Community review</h1><p>Check the organization, links and permission to use media. Share payment links privately after approval.</p>
        ${
            rows
                .reverse()
                .map((x) => {
                    const org = x.kind === 'nonprofit';
                    const button = (action, label) =>
                        `<button class="cm-button" data-action="${action}">${label}</button>`;
                    return `<article class="cm-review" data-id="${esc(x.id)}" data-revision="${x.revision}">
            <small>${x.kind} · ${esc(x.status)} ${x.hidden ? '· Hidden' : ''} ${x.month ? '· ' + month(x.month) : ''}</small>
            <h2>${esc(x.name)}</h2><p>${esc(x.email)} · ${org ? '$250 × 12' : esc(x.date + ' ' + x.time + ' PT · ' + x.place)}</p>
            ${x.requestedMonth ? `<p>Requested ${month(x.requestedMonth)}${x.renewalSent ? ' · Renewal invitation sent' : ''}</p>` : ''}
            <p>${esc(x.summary)}</p>${outbound(x.website, 'Website')} ${outbound(x.donate, 'Donation page')}
            ${
                ['pending', 'approved'].includes(x.status)
                    ? `<div class="cm-actions">${org ? `<select aria-label="Spotlight month" name="month"><option value="">Select month</option>${months.map((m) => `<option value="${m}" ${(x.month || x.requestedMonth) === m && !reserved.some((y) => y !== x && y.month === m) ? 'selected' : ''} ${reserved.some((y) => y !== x && y.month === m) ? 'disabled' : ''}>${month(m)}</option>`).join('')}</select>` : ''}
            ${button('approve', org ? 'Reserve month' : 'Publish event')}${button('decline', 'Decline')}</div>`
                    : ''
            }
            ${
                org
                    ? `<details><summary>Spotlight media</summary><label>Photo URL<input name="photo" value="${esc(x.photo)}"></label><label>Video link<input name="video" value="${esc(x.video)}"></label><label>Upcoming event<select name="eventId"><option value="">None</option>${rows
                          .filter(
                              (y) => y.kind === 'event' && y.status === 'active' && !y.hidden && y.date >= today,
                          )
                          .map(
                              (y) =>
                                  `<option value="${esc(y.id)}" ${x.eventId === y.id ? 'selected' : ''}>${esc(y.name)} · ${y.date}</option>`,
                          )
                          .join('')}</select></label>${button('media', 'Save media')}</details>`
                    : ''
            }
            ${x.status === 'approved' ? button('checkout', 'Create private payment link') : ''}
            ${x.url ? `<label>Private link<input readonly value="${esc(x.url)}"></label>` : ''}
            ${org && ['waiting', 'active', 'scheduled', 'unpaid'].includes(x.status) ? button('sync', 'Check payment') : ''}
            ${x.status === 'active' ? button('visibility', x.hidden ? 'Show listing' : 'Hide listing') : ''}
            <p role="alert"></p></article>`;
                })
                .join('') || '<p>No submissions yet.</p>'
        }`;
    }
    const compact = document.querySelector('.join-compact');
    const oldJoin = compact?.getAttribute('href');
    const footerLinks = [...document.querySelectorAll('.policy-links a')].filter((a) =>
        ['/terms/', '/apply/#manage'].includes(a.getAttribute('href')),
    );
    async function route() {
        const current = ++version;
        const key = location.hash.slice(1);
        const active = ['events', 'nonprofits', 'community-review'].includes(key);
        main.classList.toggle('is-community', active);
        document.body.classList.toggle('cm-coastal', key === 'nonprofits');
        if (compact) {
            const entry = key === 'events' || key === 'nonprofits';
            compact.setAttribute('href', entry ? '#' + key : oldJoin);
            compact.textContent = entry ? (key === 'events' ? 'Submit ↗' : 'Apply ↗') : 'Join ↗';
            compact.onclick = entry
                ? (e) => {
                      e.preventDefault();
                      if (key === 'nonprofits' && !data.available.length)
                          location.href = 'mailto:cerneymedia@gmail.com?subject=Nonprofit%20waitlist';
                      else apply(key === 'events' ? 'event' : 'nonprofit');
                  }
                : null;
        }
        footerLinks.forEach((a) => (a.hidden = active));
        section.hidden = !active;
        section.replaceChildren();
        if (dialog.open) dialog.close();
        nav.querySelectorAll('a').forEach((a, i) =>
            a.setAttribute('aria-current', (active ? tabs[i] === key : i === 0) ? 'page' : 'false'),
        );
        document.title = active ? (labels[tabs.indexOf(key)] || 'Community review') + ' | Cerney Selects' : title;
        if (!active) {
            if (key === 'businesses') window.scrollTo(0, 0);
            return;
        }
        window.scrollTo(0, 0);
        try {
            if (key === 'community-review') {
                const queue = await request({ action: 'list' });
                if (current === version) reviews(queue);
            } else {
                if (current > 1) data = await request();
                if (current !== version) return;
                yearChoice = null;
                if (key === 'events') events();
                else nonprofits();
            }
        } catch (e) {
            section.innerHTML = `<p>${esc(e.message)}</p>${key === 'community-review' ? '<a href="/admin/spotlight/">Business dashboard</a>' : ''}`;
        }
    }
    async function click(e) {
        const button = e.target.closest('button');
        if (!button) return;
        const { apply: kind, year, month: m, action } = button.dataset;
        if (kind) {
            apply(kind);
            if (button.dataset.request)
                dialog.querySelector('[name=requestedMonth]').value = button.dataset.request;
        }
        if (year) {
            yearChoice = year;
            nonprofits();
        }
        if (m) {
            nonprofits(data.partners.find((p) => p.month === m));
            const card = section.querySelector('.cm-feature');
            card.focus({ preventScroll: true });
            card.scrollIntoView({
                behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
                block: 'center',
            });
        }
        if (action) {
            const row = button.closest('article');
            const payload = { action, id: row.dataset.id, revision: Number(row.dataset.revision) };
            for (const el of row.querySelectorAll('[name]')) payload[el.name] = el.value;
            if (action === 'visibility') payload.hidden = button.textContent === 'Hide listing';
            const when = action === 'approve' && payload.month ? ' in ' + month(payload.month) : '';
            if (
                ['decline', 'checkout', 'approve'].includes(action) &&
                !confirm(button.textContent + ' for ' + row.querySelector('h2').textContent + when + '?')
            )
                return;
            button.disabled = true;
            try {
                await request(payload);
                await route();
            } catch (err) {
                row.querySelector('[role=alert]').textContent = err.message;
                button.disabled = false;
            }
        }
    }
    request()
        .then((result) => {
            if (!Array.isArray(result.partners)) return;
            data = result;
            nav = document.createElement('nav');
            nav.className = 'cm-nav';
            nav.setAttribute('aria-label', 'Explore Cerney Selects');
            nav.innerHTML = labels
                .map(
                    (label, i) =>
                        `<a href="#${tabs[i]}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${icons[i]}"/></svg><span>${label}</span></a>`,
                )
                .join('');
            main.prepend(nav);
            section = document.createElement('section');
            section.className = 'cm';
            section.addEventListener(
                'error',
                (event) => {
                    if (event.target instanceof HTMLImageElement) event.target.hidden = true;
                },
                true,
            );
            main.append(section);
            dialog = document.createElement('dialog');
            dialog.className = 'cm cm-dialog';
            dialog.setAttribute('aria-label', 'Send for review');
            document.body.append(dialog);
            window.addEventListener('hashchange', route);
            section.addEventListener('click', click);
            route();
        })
        .catch(() => {}); // An unavailable program must not disrupt the directory.
})();
