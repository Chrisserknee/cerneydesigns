(() => {
    'use strict';
    const main = document.querySelector('#main');
    const endpoint = '/api/spotlight?handler=community';
    const esc = (s) =>
        String(s ?? '').replace(
            /[&<>"']/g,
            (c) =>
                ({
                    '&': '&amp;',
                    '<': '&lt;',
                    '>': '&gt;',
                    '"': '&quot;',
                    "'": '&#39;',
                })[c],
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
                ? {
                      method: 'POST',
                      headers: {
                          'Content-Type': 'application/json',
                      },
                      body: JSON.stringify(body),
                  }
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
        <p>Each nonprofit receives a 12-month website listing and one sponsored video with Chris Cerney during that year. We feature a different nonprofit each month and confirm your month with you before payment. There’s no fee to apply.</p>
        <p>After you authorize your card, we bill $250 USD monthly for one year. The 12 payments total $3,000. The directory listing begins after the first successful payment and stays visible while paid. Missing payments can interrupt visibility.</p>
        <p>After the term ends, we’ll invite you to apply for another year. There is no automatic renewal. For billing changes or cancellation questions, email <a href="mailto:cerneymedia@gmail.com">cerneymedia@gmail.com</a>.</p>
        <p>Paid spotlights are labeled. Partnerships do not influence independent reporting. You authorize Cerney Media to publish the approved materials you provide.</p></details>`;
    function nonprofits(selected) {
        const p = selected || data.partners.find((p) => p.month === data.months[0]);
        const cards = data.partners
            .map(
                (item) => `<button data-month="${item.month}" aria-pressed="${p === item}">
            <span class="cm-thumbnail">${item.photo ? `<img loading="lazy" referrerpolicy="no-referrer" src="${esc(item.photo)}" alt="">` : ''}<span class="cm-tag">${month(item.month)}</span></span>
            <strong>${esc(item.name)} <i aria-hidden="true">↗</i></strong></button>`,
            )
            .join('');
        section.innerHTML = `<header class="cm-hero"><h1>Support Local Nonprofits</h1>
            <p>Meet the people making a difference in Monterey County.</p>
            ${data.accepting ? '<button class="cm-button gold" data-apply="nonprofit">Become a nonprofit partner <span aria-hidden="true">→</span></button>' : '<a class="cm-button gold" href="mailto:cerneymedia@gmail.com?subject=Nonprofit%20waitlist">Ask about openings →</a>'}</header>
            ${new URLSearchParams(location.search).get('setup') === 'received' ? '<p class="cm-receipt">We’ll verify your payment before your listing goes live.</p>' : ''}
            ${p ? feature(p) : !cards ? `<div class="cm-welcome">${lineIcon(icons[1])}<h2>No nonprofit partners listed yet</h2><p>Each month, we spotlight a different nonprofit. Every partner stays listed on the website for a full year.</p></div>` : ''}
            ${cards ? `<div class="cm-calendar"><h2>Nonprofit partners</h2></div><div class="cm-months">${cards}</div>` : ''}
            <section class="cm-benefits" aria-label="How the program works">
            <h2>How the <br>program works</h2>
            ${benefit('M4 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM16 10l6-4v12l-6-4', 'One video spotlight', 'Chris Cerney features your nonprofit once during the year.')}
            ${benefit(icons[2], 'Your spotlight month', 'We feature a different nonprofit each month and confirm yours before you pay.')}
            ${benefit('M3 9h5l12-5v16L8 15H3zM5 15l1 6h4l-2-6M8 9v6M22 10v4', '12-month listing', 'Share your work, events and fundraising links all year.')}
            ${benefit(icons[1], '$250 a month', '12 payments, $3,000 total. No automatic renewal.')}
            </section>
            ${terms}
            <p class="cm-fine">Paid partnerships have no influence over Chris Cerney’s independent reporting. Donations go directly through each organization’s website.</p>`;
    }
    function eventInfo(event) {
        const day = new Date(event.date + 'T' + event.time + ':00Z');
        const format = (opts) =>
            day.toLocaleString('en-US', {
                ...opts,
                timeZone: 'UTC',
            });
        return {
            day: day.getUTCDate(),
            month: format({
                month: 'short',
            }),
            weekday: format({
                weekday: 'long',
            }),
            date: format({
                month: 'long',
                day: 'numeric',
                year: 'numeric',
            }),
            time: format({
                hour: 'numeric',
                minute: '2-digit',
            }),
        };
    }
    const locationIcon = 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0z M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0';
    const timeIcon = 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2';
    function eventArt(event, first = false) {
        const info = eventInfo(event);
        return `<div class="ev-art${event.sponsored ? ' ev-flyer' : ''}">
          ${event.photo ? `<img src="${esc(event.photo)}" referrerpolicy="no-referrer" alt="${esc(event.name)} flyer" ${first ? 'fetchpriority="high"' : 'loading="lazy"'}>` : ''}
          <time datetime="${event.date}"><span>${info.month}</span>${info.day}</time></div>`;
    }
    function eventDetails(event, idx, featured = false) {
        const info = eventInfo(event);
        return `<div class="ev-info">
        <small>${event.sponsored ? 'Paid promotion · ' : ''}${featured ? (event.date === data.today ? 'Today' : 'Up next') : 'Community event'}</small>
        <h2>${esc(event.name)}</h2>
        <div class="ev-facts">
        <div>${lineIcon(timeIcon)}<span>${info.weekday}, ${info.date} · ${info.time} PT</span></div>
        <div>${lineIcon(locationIcon)}<span>${esc(event.place)}</span></div>
        </div>
        <p>${esc(event.summary)}</p>
        <div class="ev-links">
            <a class="cm-button ev-solid" href="${esc(event.website)}" target="_blank" rel="sponsored noopener noreferrer">Event details ↗</a>
            ${event.sponsored ? `<a class="cm-button ev-save" href="${esc(event.photo)}" target="_blank" rel="noopener">View flyer ↗</a>` : ''}
            <button class="cm-button ev-save" type="button" data-save-event="${idx}">${lineIcon(icons[2])} Add to calendar</button>
        </div></div>`;
    }
    function eventGrid(key) {
        const list = section.querySelector('.ev-grid');
        section
            .querySelectorAll('[data-event-filter]')
            .forEach((b) => b.setAttribute('aria-pressed', b.dataset.eventFilter === key ? 'true' : 'false'));
        list.innerHTML = data.events
            .map((e, i) => {
                if (!i || (key !== 'all' && !e.date.startsWith(key))) return '';
                const info = eventInfo(e);
                return `<button type="button" class="ev-mini" data-show-event="${i}">
            ${eventArt(e)}
            <div class="ev-mini-body">
                <small>Paid · ${info.weekday} · ${info.time}</small>
                <h3>${esc(e.name)} <span aria-hidden="true">↗</span></h3>
                <div>${lineIcon(locationIcon)}${esc(e.place)}</div>
            </div></button>`;
            })
            .join('');
    }
    function events() {
        const first = data.events[0];
        const months = [...new Set(data.events.slice(1).map((e) => e.date.slice(0, 7)))];
        const filters =
            months.length > 1
                ? `<div class="ev-filters" role="group" aria-label="Filter more events by month">
        <button data-event-filter="all">All dates</button>${months.map((m) => `<button data-event-filter="${m}">${month(m).split(' ')[0]}${months.some((other) => other !== m && other.slice(5) === m.slice(5)) ? ' ' + m.slice(0, 4) : ''}</button>`).join('')}</div>`
                : '';
        section.innerHTML = `<header class="ev-hero">
            <div><h1>Community Events</h1><p>Markets, live music and ways to give back across Monterey County.</p></div>
            <button class="cm-button ev-submit" data-apply="event">${lineIcon('M12 5v14M5 12h14')} Promote an event</button>
        </header>
        ${new URLSearchParams(location.search).get('eventPayment') === 'received' ? '<p class="cm-receipt">Thank you. We’ll verify your payment before publishing your event.</p>' : ''}
        ${first ? `<article class="cm-event ev-ticket">${eventArt(first, true)}${eventDetails(first, 0, true)}</article>` : `<div class="ev-empty">${lineIcon(icons[2])}<h2>No upcoming events yet</h2><p>Have something planned? Send us your flyer and event details.</p></div>`}
        ${months.length ? `<div class="ev-head"><h2>More events</h2>${filters}</div><div class="ev-grid" aria-live="polite"></div>` : ''}
        ${first ? `<div class="ev-note">${lineIcon(icons[2])}<p>All times are Pacific. Check the organizer’s event page for updates before you go.</p></div>` : ''}`;
        section.insertAdjacentHTML(
            'beforeend',
            `<aside class="ev-offer">
          <div><small>Event promotion</small><h2>$250 <span>per event</span></h2></div>
          <div><h3>On Cerney Selects and Instagram</h3>
          <p>Your event stays listed through the event date. Request a date before the event for one sponsored feed post on Chris Cerney’s Instagram.</p>
          <p>You supply the flyer and description. We review each request before payment.</p>
          <button class="cm-button ev-submit" data-apply="event">Submit your flyer →</button></div>
        </aside>`,
        );
        if (months.length) eventGrid('all');
    }
    function showEvent(idx) {
        const e = data.events[idx];
        dialog.classList.add('ev-dialog');
        dialog.setAttribute('aria-label', e.name);
        dialog.innerHTML = `${eventArt(e, true)}${eventDetails(e, idx)}<button type="button" class="cm-close" aria-label="Close event details">×</button>`;
        dialog.querySelector('.cm-close').onclick = () => dialog.close();
        dialog.querySelector('.ev-save').onclick = () => saveEvent(e);
        dialog.onclose = () => {
            dialog.classList.remove('ev-dialog');
            dialog.setAttribute('aria-label', 'Send for review');
            dialog.onclose = null;
        };
        dialog.showModal();
    }
    // Import the local start in the organizer's time zone. No end time is collected.
    function saveEvent(e) {
        const clean = (value) => value.replace(/[\\,;]/g, (ch) => '\\' + ch).replace(/[\r\n]+/g, '\\n');
        const stamp = new Date()
            .toISOString()
            .replace(/[-:]/g, '')
            .replace(/\.\d+Z$/, 'Z');
        const start = e.date.replaceAll('-', '') + 'T' + e.time.replace(':', '') + '00';
        const uid = Array.from(e.name + e.website).reduce(
            (h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0,
            2166136261,
        );
        const lines = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//Cerney Selects//Community Events//EN',
            'BEGIN:VEVENT',
            'UID:' + start + '-' + uid + '@cerneyselects.com',
            'DTSTAMP:' + stamp,
            'DTSTART;TZID=America/Los_Angeles:' + start,
            'SUMMARY:' + clean(e.name),
            'LOCATION:' + clean(e.place),
            'DESCRIPTION:' + clean(e.summary),
            'URL:' + e.website,
            'END:VEVENT',
            'END:VCALENDAR',
            '',
        ];
        const encoder = new TextEncoder();
        function fold(line) {
            let result = '',
                size = 0;
            for (const char of line) {
                const bytes = encoder.encode(char).length;
                if (size + bytes > 75) {
                    result += '\r\n ';
                    size = 1;
                }
                result += char;
                size += bytes;
            }
            return result;
        }
        const link = document.createElement('a');
        link.href = URL.createObjectURL(
            new Blob([lines.map(fold).join('\r\n')], {
                type: 'text/calendar;charset=utf-8',
            }),
        );
        link.download = 'cerney-selects-' + e.date + '-' + uid + '.ics';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    }
    const shiftDay = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
    async function encodeFlyer(file) {
        if (
            !file ||
            !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
            file.size > 15 * 1024 * 1024
        )
            throw Error('Choose a JPG, PNG or WebP image up to 15 MB.');
        const img = new Image();
        img.src = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(Error('Please choose the flyer again.'));
            reader.readAsDataURL(file);
        });
        try {
            await img.decode();
        } catch {
            throw Error('This image could not be opened. Try exporting it as a JPG.');
        }

        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight));
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        if (Math.min(canvas.width, canvas.height) < 300)
            throw Error('Choose a larger flyer, at least 300 pixels on each side.');
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.95, 0.88, 0.8, 0.7]) {
            const jpeg = canvas.toDataURL('image/jpeg', quality).split(',')[1];
            if (jpeg && jpeg.length <= 2200000) return jpeg;
        }
        throw Error('Please upload a smaller version of the flyer.');
    }
    function apply(kind) {
        const org = kind === 'nonprofit';
        dialog.innerHTML = `<form><button type="button" class="cm-close" aria-label="Close">×</button>
            <h2>${org ? 'Nonprofit partnership' : 'Promote your event'}</h2>
            <p>${org ? 'Your partnership includes a 12-month listing and one sponsored video with Chris Cerney. We feature a different nonprofit each month and confirm your month before you pay. Apply for free. If approved, pay $250 a month for 12 months ($3,000 total). No automatic renewal.' : 'One $250 payment covers your Cerney Selects listing through the event date and one sponsored feed post on Chris Cerney’s Instagram. We confirm availability before you pay.'}</p>
            ${text('name', org ? 'Organization name' : 'Event name', 90)}
            ${text('email', 'Contact email (private)', 200, 'email')}
            ${text('website', org ? 'Organization website' : 'Event link', 500, 'url')}
            ${
                org
                    ? text('donate', 'Donation link (optional)', 500, 'url', true)
                    : `<div class="cm-dates"><label>Event date<input type="date" name="date" required min="${shiftDay(data.today, 2)}"></label><label>Start time<input type="time" name="time" required></label></div>${text('place', 'Venue and city', 145)}
            <label>Requested Instagram feed post date<input type="date" name="postDate" required disabled min="${shiftDay(data.today, 1)}"></label>
            <p class="ev-hint">Choose your event date first, then select any future day before it for the feed post. All dates and times are Pacific.</p>
            <label>Your finished flyer<input type="file" required name="flyer" accept="image/jpeg,image/png,image/webp"></label>
            <p class="ev-hint">JPG, PNG or WebP up to 15 MB. Please supply artwork ready to publish, at least 300 pixels on each side.</p>
            <img class="ev-preview" hidden alt="Your flyer preview">`
            }
            <label>${org ? 'What does your organization do?' : 'Your proposed description (340 characters)'}<textarea maxlength="340" name="summary" required rows="3"></textarea></label>
            <input type="text" name="fax" hidden tabindex="-1" autocomplete="off">
            ${org ? terms : `<p class="ev-policy">We may edit your description for clarity, accuracy and editorial standards. Promotions are labeled as paid. TikTok and independent news coverage are not included. <a href="/terms/#community-events" target="_blank" rel="noopener">Event terms ↗</a></p>`}
            <label class="cm-agree"><input type="checkbox" name="agree" required>${org ? 'I’m authorized to apply and agree to the nonprofit terms for 12 monthly payments of $250. Billing starts after approval and card setup. Sponsorship does not buy news coverage.' : 'I have the rights to share this flyer and description. I agree to the one-time $250 promotion and the editing terms above.'}</label>
            <p role="alert"></p><button class="cm-button gold">Send for review →</button></form>`;
        if (!org) {
            const f = dialog.querySelector('form');
            const { date, postDate, flyer } = f.elements;
            date.oninput = () => {
                postDate.disabled = !date.value || !date.validity.valid;
                if (!postDate.disabled) postDate.max = shiftDay(date.value, -1);
                if (postDate.disabled || !postDate.validity.valid) postDate.value = '';
            };
            flyer.onchange = async () => {
                const file = flyer.files[0],
                    preview = f.querySelector('.ev-preview');
                preview.hidden = true;
                preview.removeAttribute('src');
                f.querySelector('[role=alert]').textContent = '';
                if (!file) return;
                try {
                    const value = await encodeFlyer(file);
                    if (flyer.files[0] !== file) return;
                    preview.src = 'data:image/jpeg;base64,' + value;
                    preview.hidden = false;
                } catch (err) {
                    if (flyer.files[0] === file) {
                        flyer.value = '';
                        f.querySelector('[role=alert]').textContent = err.message;
                    }
                }
            };
        }
        dialog.showModal();
        dialog.scrollTop = 0;
        dialog.querySelector('.cm-close').onclick = () => dialog.close();
        dialog.querySelector('form').onsubmit = async (e) => {
            e.preventDefault();
            const form = e.target;
            const b = Object.fromEntries(new FormData(form));
            e.submitter.disabled = true;
            try {
                if (!org) {
                    b.terms = 'event-instagram-250-v1';
                    b.flyer = await encodeFlyer(b.flyer);
                }
                await request({
                    ...b,
                    agree: true,
                    kind,
                    action: 'apply',
                });
                form.innerHTML =
                    '<h2>Thanks for reaching out!</h2><p>We received your submission. Our team will review it and confirm the date with you before payment.</p><button class="cm-button primary" type="button">Done</button>';
                form.querySelector('button').onclick = () => dialog.close();
                form.querySelector('button').focus();
            } catch (err) {
                form.querySelector('[role=alert]').textContent = err.message;
                e.submitter.disabled = false;
            }
        };
    }
    function reviews({ rows, months, today, billingReady, eventBillingReady }) {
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
            ${x.renewalSent ? '<p>Renewal invitation sent</p>' : ''}
            ${
                !org
                    ? `<p><b>$250 once · Instagram feed ${esc(x.postDate)} PT</b></p>
            ${
                x.status !== 'declined'
                    ? `<a class="cm-button" href="${endpoint}&amp;flyer=${esc(x.id)}" target="_blank" rel="noopener">Open flyer ↗</a>
            <a class="cm-button" href="${endpoint}&amp;flyer=${esc(x.id)}" download="event-flyer.jpg">Download flyer</a>`
                    : ''
            }
            <p>Organizer’s description</p><p>${esc(x.originalSummary)}</p>
            ${!['declined', 'issuing'].includes(x.status) ? `<label>Publication copy<textarea name="summary" rows="4" maxlength="340">${esc(x.summary)}</textarea></label>${button('edit', 'Save description')}` : ''}
            ${x.postedAt ? '<p>Instagram feed post completed</p>' : x.status === 'active' ? `<p>${today >= x.postDate ? 'Post due' : 'Scheduled date'} · ${esc(x.postDate)} PT. Publish the flyer once to the Instagram feed and label it as paid.</p>${button('posted', 'Mark feed post complete')}` : ''}`
                    : `<p>${esc(x.summary)}</p>`
            }${outbound(x.website, 'Website')} ${outbound(x.donate, 'Donation page')}
            ${
                ['pending', 'approved'].includes(x.status)
                    ? `<div class="cm-actions">${org ? `<select aria-label="Spotlight month" name="month"><option value="">Select month</option>${months.map((m) => `<option value="${m}" ${x.month === m && !reserved.some((y) => y !== x && y.month === m) ? 'selected' : ''} ${reserved.some((y) => y !== x && y.month === m) ? 'disabled' : ''}>${month(m)}${reserved.some((y) => y !== x && y.month === m) ? ' · Reserved' : ''}</option>`).join('')}</select>` : ''}
            ${button('approve', org ? 'Reserve month' : 'Approve $250 promotion')}${button('decline', 'Decline')}</div>`
                    : ''
            }
            ${
                org
                    ? `<details><summary>Spotlight media</summary><label>Photo URL<input name="photo" value="${esc(x.photo)}"></label><label>Video link<input name="video" value="${esc(x.video)}"></label><label>Upcoming event<select name="eventId"><option value="">None</option>${rows
                          .filter(
                              (y) =>
                                  y.kind === 'event' && y.status === 'active' && !y.hidden && y.date >= today,
                          )
                          .map(
                              (y) =>
                                  `<option value="${esc(y.id)}" ${x.eventId === y.id ? 'selected' : ''}>${esc(y.name)} · ${y.date}</option>`,
                          )
                          .join('')}</select></label>${button('media', 'Save media')}</details>`
                    : ''
            }
            ${['approved', 'issuing'].includes(x.status) ? ((org ? billingReady : eventBillingReady) ? button('checkout', x.status === 'issuing' ? 'Retry private link' : 'Create private payment link') : '<p>Payment links are disabled until Stripe is ready.</p>') : ''}
            ${x.url ? `<label>Private link<input readonly value="${esc(x.url)}"></label>` : ''}
            ${['waiting', 'active', 'scheduled', 'unpaid'].includes(x.status) ? button('sync', 'Check payment') : ''}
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
        document.body.classList.toggle('cm-evening', key === 'events');
        if (compact) {
            const entry = key === 'events' || key === 'nonprofits';
            compact.setAttribute('href', entry ? '#' + key : oldJoin);
            compact.textContent = entry ? (key === 'events' ? 'Submit ↗' : 'Apply ↗') : 'Join ↗';
            compact.onclick = entry
                ? (e) => {
                      e.preventDefault();
                      if (key === 'nonprofits' && !data.accepting)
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
        document.title = active
            ? (labels[tabs.indexOf(key)] || 'Community review') + ' | Cerney Selects'
            : title;
        if (!active) {
            if (key === 'businesses') window.scrollTo(0, 0);
            return;
        }
        window.scrollTo(0, 0);
        try {
            if (key === 'community-review') {
                const queue = await request({
                    action: 'list',
                });
                if (current === version) reviews(queue);
            } else {
                const latest = current > 1 ? await request() : data;
                if (current !== version) return;
                data = latest;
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
        const { apply: kind, month: m, action } = button.dataset;
        if (button.dataset.showEvent) return showEvent(Number(button.dataset.showEvent));
        if (button.dataset.saveEvent) return saveEvent(data.events[Number(button.dataset.saveEvent)]);
        if (button.dataset.eventFilter) return eventGrid(button.dataset.eventFilter);
        if (kind) apply(kind);
        if (m) {
            nonprofits(data.partners.find((p) => p.month === m));
            const card = section.querySelector('.cm-feature');
            card.focus({
                preventScroll: true,
            });
            card.scrollIntoView({
                behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
                block: 'center',
            });
        }
        if (action) {
            const row = button.closest('article');
            const payload = {
                action,
                id: row.dataset.id,
                revision: Number(row.dataset.revision),
            };
            for (const el of row.querySelectorAll('[name]')) payload[el.name] = el.value;
            if (action === 'visibility') payload.hidden = button.textContent === 'Hide listing';
            if (action === 'approve' && row.querySelector('[name=month]') && !payload.month) {
                row.querySelector('[role=alert]').textContent = 'Select a spotlight month before approving.';
                row.querySelector('[name=month]').focus();
                return;
            }
            const when = action === 'approve' && payload.month ? ' in ' + month(payload.month) : '';
            if (
                ['decline', 'checkout', 'approve', 'posted'].includes(action) &&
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
