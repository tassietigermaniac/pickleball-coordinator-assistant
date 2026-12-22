const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fetchOpenSportsEvent, validateOpenSportsUrl } = require('./opensports');

const eventUrl = 'https://opensports.net/event';
const pageFor = (post) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { initialState: { postDetail: { list: [post] } } } })}</script>`;
const order = (firstName, lastName) => ({ id: 1, status: 'paid', attendeeSummary: [{ userSummary: { firstName, lastName, userID: 9 } }] });
// Shape of a real event page: one `attending` entry per order, plus the counts.
const eventHtml = pageFor({ title: 'Test event', hideAttendees: false, registeredAttendees: 0, attending: [] });

test('a real-shaped roster is parsed, and a confirmed empty roster is accepted', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(pageFor({
    title: 'Social', hideAttendees: false, registeredAttendees: 2, attending: [order('Ana', 'Lee'), order('Ben', 'Ng')],
  })));
  const event = await fetchOpenSportsEvent(eventUrl);
  assert.deepEqual(event.attendees.map((a) => a.name), ['Ana Lee', 'Ben Ng']);

  t.mock.method(globalThis, 'fetch', async () => new Response(eventHtml));
  assert.equal((await fetchOpenSportsEvent(eventUrl)).attendeeCount, 0);
});

test('a roster that did not come through is refused instead of read as empty', async (t) => {
  for (const [label, post, message] of [
    ['attending missing', { title: 'Social', registeredAttendees: 12 }, /Couldn't read the attendee list/],
    ['attending missing, no counts', { title: 'Social' }, /Couldn't read the attendee list/],
    ['attending not a list', { title: 'Social', attending: { count: 3 } }, /Couldn't read the attendee list/],
    ['registrations but no names', { title: 'Social', registeredAttendees: 5, attending: [] }, /Couldn't read the attendee list/],
    ['empty list, count missing', { title: 'Social', attending: [] }, /Couldn't read the attendee list/],
    ['empty list, count null', { title: 'Social', registeredAttendees: null, attending: [] }, /Couldn't read the attendee list/],
    ['empty list, count as text', { title: 'Social', registeredAttendees: '14', attending: [] }, /Couldn't read the attendee list/],
    ['empty list, fractional count', { title: 'Social', registeredAttendees: 0.5, attending: [] }, /Couldn't read the attendee list/],
    ['fewer names than registrations', { title: 'Social', registeredAttendees: 3, attending: [order('Ana', 'Lee'), order('Ben', 'Ng')] }, /Couldn't read the attendee list/],
    ['one unreadable record among readable ones', { title: 'Social', registeredAttendees: 2, attending: [order('Ana', 'Lee'), { attendeeSummary: [{ userSummary: {} }] }] }, /Couldn't read the attendee list/],
    ['an order without attendee records', { title: 'Social', registeredAttendees: 1, attending: [order('Ana', 'Lee'), { id: 2 }] }, /Couldn't read the attendee list/],
    ['orders without readable names', { title: 'Social', registeredAttendees: 1, attending: [{ attendeeSummary: [{ userSummary: { firstName: 7 } }] }] }, /Couldn't read the attendee list/],
    ['organiser hides attendees', { title: 'Social', hideAttendees: true, registeredAttendees: 8 }, /hides its attendee list/],
  ]) {
    t.mock.method(globalThis, 'fetch', async () => new Response(pageFor(post)));
    await assert.rejects(fetchOpenSportsEvent(eventUrl), (err) => err.statusCode === 422 && message.test(err.message), label);
  }
});

test('pasted HTTP links upgrade and unsafe initial URLs are rejected', () => {
  assert.equal(validateOpenSportsUrl('http://opensports.net/event'), eventUrl);
  for (const url of [
    'ftp://opensports.net/event',
    'https://opensports.net.example.org/event',
    'https://user:password@opensports.net/event',
    'https://opensports.net:8443/event',
  ]) {
    assert.throws(() => validateOpenSportsUrl(url), { statusCode: 400 });
  }
});

test('follows three allowlisted redirects, cancels their bodies and shares one signal', async (t) => {
  const targets = [eventUrl, 'https://www.opensports.net/event', eventUrl, 'https://opensports.net/final'];
  const locations = [targets[1], targets[2], '/final'];
  let cancelled = 0;
  let index = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const requestIndex = index++;
    assert.equal(url, targets[requestIndex]);
    assert.equal(options.redirect, 'manual');
    if (requestIndex === locations.length) return new Response(eventHtml);
    const body = new ReadableStream({ cancel: () => { cancelled += 1; } });
    return new Response(body, { status: 302, headers: { Location: locations[requestIndex] } });
  });

  assert.equal((await fetchOpenSportsEvent(eventUrl)).title, 'Test event');
  assert.equal(cancelled, 3);
  assert.equal(fetch.mock.callCount(), 4);
  const signal = fetch.mock.calls[0].arguments[1].signal;
  assert.ok(signal instanceof AbortSignal);
  for (const call of fetch.mock.calls) assert.equal(call.arguments[1].signal, signal);
});

test('rejects unsafe redirect targets before making another request', async (t) => {
  for (const target of [
    'https://example.org/event',
    'http://opensports.net/event',
    'https://user@opensports.net/event',
    'https://opensports.net:8443/event',
  ]) {
    await t.test(target, async (subtest) => {
      const fetch = subtest.mock.method(globalThis, 'fetch', async () => Response.redirect(target));
      await assert.rejects(fetchOpenSportsEvent(eventUrl), /unsafe redirect/);
      assert.equal(fetch.mock.callCount(), 1);
    });
  }
});

test('rejects a fourth redirect', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.redirect(eventUrl));
  await assert.rejects(fetchOpenSportsEvent(eventUrl), /too many redirects/i);
  assert.equal(fetch.mock.callCount(), 4);
});

test('rejects oversized streaming bodies without trusting Content-Length', async (t) => {
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); },
    cancel() { cancelled = true; },
  });
  t.mock.method(globalThis, 'fetch', async () => new Response(body));
  await assert.rejects(fetchOpenSportsEvent(eventUrl), /exceeded the 5 MiB limit/);
  assert.equal(cancelled, true);
});

test('the same deadline aborts a stalled response body after a redirect', async (t) => {
  const deadline = new AbortController();
  const timeout = t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  let reading;
  const started = new Promise((resolve) => { reading = resolve; });
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    assert.equal(signal, deadline.signal);
    if (++requests === 1) return Response.redirect(eventUrl);
    return new Response(new ReadableStream({
      start(controller) {
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        reading();
      },
    }));
  });
  const result = assert.rejects(fetchOpenSportsEvent(eventUrl), { name: 'AbortError' });
  await started;
  deadline.abort();
  await result;
  assert.equal(timeout.mock.callCount(), 1);
  assert.deepEqual(timeout.mock.calls[0].arguments, [10_000]);
});
