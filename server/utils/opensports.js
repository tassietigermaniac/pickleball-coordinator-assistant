const FETCH_DEADLINE_MS = 10_000;
const MAX_REDIRECTS = 3;
const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const OPENSPORTS_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-AU,en;q=0.9',
};

function isAllowedOpenSportsHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'opensports.net' || host === 'www.opensports.net';
}

function parseOpenSportsUrl(url, upgradeHttp) {
  if (!url || typeof url !== 'string') {
    throw Object.assign(new Error('OpenSports URL is required.'), { statusCode: 400 });
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw Object.assign(new Error('Invalid OpenSports URL.'), { statusCode: 400 });
  }
  if (!isAllowedOpenSportsHost(parsed.hostname)) {
    throw Object.assign(new Error('Only opensports.net URLs are supported.'), { statusCode: 400 });
  }
  if (parsed.username || parsed.password || parsed.port) {
    throw Object.assign(new Error('OpenSports URLs cannot contain credentials or a non-default port.'), { statusCode: 400 });
  }
  if (upgradeHttp && parsed.protocol === 'http:') parsed.protocol = 'https:';
  if (parsed.protocol !== 'https:') {
    throw Object.assign(new Error('Only HTTPS OpenSports URLs are supported.'), { statusCode: 400 });
  }
  return parsed.toString();
}

function validateOpenSportsUrl(url) {
  return parseOpenSportsUrl(url, true);
}

async function readOpenSportsPage(response) {
  if (!response.body) return '';
  const decoder = new TextDecoder();
  let bytes = 0;
  const parts = [];
  // Count decoded HTTP body bytes as they arrive, even without Content-Length.
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_PAGE_BYTES) throw new Error('OpenSports response exceeded the 5 MiB limit.');
    parts.push(decoder.decode(chunk, { stream: true }));
  }
  parts.push(decoder.decode());
  return parts.join('');
}

async function fetchOpenSportsPage(url) {
  const signal = AbortSignal.timeout(FETCH_DEADLINE_MS);
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetch(current, { headers: OPENSPORTS_HEADERS, redirect: 'manual', signal });
    if (response.ok) return readOpenSportsPage(response);
    await response.body?.cancel();
    if (REDIRECT_STATUSES.has(response.status)) {
      if (hop === MAX_REDIRECTS) throw new Error('Too many redirects from OpenSports.');
      const location = response.headers.get('location');
      if (!location) throw new Error('OpenSports returned a redirect without a location.');
      try {
        current = parseOpenSportsUrl(new URL(location, current).href, false);
      } catch {
        throw new Error('OpenSports returned an unsafe redirect.');
      }
      continue;
    }
    throw new Error(`HTTP ${response.status} from OpenSports`);
  }
}

function parseOpenSportsEvent(html) {
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/s);
  if (!match) {
    throw Object.assign(new Error('Could not find event data on the page. Make sure the URL is a public OpenSports event.'), { statusCode: 422 });
  }

  const nextData = JSON.parse(match[1]);
  const list = nextData?.props?.initialState?.postDetail?.list;
  if (!list || list.length === 0) {
    throw Object.assign(new Error('No event data found in page.'), { statusCode: 422 });
  }

  const post = list[0];
  // A missing or deleted event still returns a page, with a placeholder entry
  // ({ aliasID, loading, error }) instead of the event. Treating that as an empty
  // event would let a planned-player sync wipe the session's list.
  if (!post || post.error || typeof post.title !== 'string' || !post.title.trim()) {
    throw Object.assign(new Error("Couldn't find that OpenSports event. Check the link and try again."), { statusCode: 422 });
  }
  // A planned-player sync replaces the session's list with this roster, so only a
  // roster we actually received may be treated as empty. Real event pages carry
  // `attending` (one entry per order), `registeredAttendees` and `hideAttendees`.
  const unreadableRoster = () => Object.assign(
    new Error("Couldn't read the attendee list for that OpenSports event, so nothing was changed. Try again later."),
    { statusCode: 422 },
  );
  if (post.hideAttendees === true) {
    throw Object.assign(
      new Error('That OpenSports event hides its attendee list, so attendees cannot be imported.'),
      { statusCode: 422 },
    );
  }
  // The roster is trusted only when it is complete and checkable: a list of
  // orders, a whole-number registration count, every attendee record readable,
  // and at least as many names as registrations. An empty roster therefore needs
  // an explicit empty list AND a registration count of exactly 0.
  const registered = post.registeredAttendees;
  if (!Array.isArray(post.attending) || !Number.isSafeInteger(registered) || registered < 0) {
    throw unreadableRoster();
  }
  const text = (value) => (typeof value === 'string' ? value.trim() : '');
  const attendees = [];
  for (const order of post.attending) {
    const summaries = order?.attendeeSummary;
    if (!Array.isArray(summaries) || summaries.length === 0) throw unreadableRoster();
    for (const summary of summaries) {
      const user = summary?.userSummary ?? {};
      const firstName = text(user.firstName);
      const lastName = text(user.lastName);
      const name = [firstName, lastName].filter(Boolean).join(' ');
      if (!name) throw unreadableRoster();
      attendees.push({ name, firstName, lastName, userID: user.userID ?? null });
    }
  }
  if (attendees.length < registered) throw unreadableRoster();

  return {
    title: post.title ?? null,
    start: post.start ?? null,
    attendeeCount: attendees.length,
    waitlistCount: post.waitlist?.count ?? 0,
    attendees,
  };
}

async function fetchOpenSportsEvent(url) {
  const cleanUrl = validateOpenSportsUrl(url);
  const html = await fetchOpenSportsPage(cleanUrl);
  return parseOpenSportsEvent(html);
}

// Bad links get their specific 400/422 message. Anything else from the fetch
// (timeout, refused redirect, oversized page, OpenSports error page, unreadable
// page data) is logged here and shown as one friendly 502.
function sendOpenSportsFailure(res, err) {
  if (err?.statusCode === 400 || err?.statusCode === 422) {
    return res.status(err.statusCode).json({ error: err.message });
  }
  console.error('OpenSports fetch failed:', err?.stack || err);
  return res.status(502).json({
    error: "Couldn't load that OpenSports event. Check the link and try again in a moment.",
  });
}

function normaliseOpenSportsName(value) {
  return String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function attendeeNames(event) {
  return (event?.attendees ?? []).map((attendee) => attendee.name).filter(Boolean);
}

function compareAttendeeSnapshots(previousEvent, nextEvent) {
  const previousNames = attendeeNames(previousEvent);
  const nextNames = attendeeNames(nextEvent);
  const previousMap = new Map(previousNames.map((name) => [normaliseOpenSportsName(name), name]));
  const nextMap = new Map(nextNames.map((name) => [normaliseOpenSportsName(name), name]));
  const added = nextNames.filter((name) => !previousMap.has(normaliseOpenSportsName(name)));
  const removed = previousNames.filter((name) => !nextMap.has(normaliseOpenSportsName(name)));
  return {
    added,
    removed,
    attendeeDelta: nextNames.length - previousNames.length,
    waitlistDelta: (nextEvent?.waitlistCount ?? 0) - (previousEvent?.waitlistCount ?? 0),
  };
}

module.exports = {
  attendeeNames,
  compareAttendeeSnapshots,
  fetchOpenSportsEvent,
  isAllowedOpenSportsHost,
  normaliseOpenSportsName,
  sendOpenSportsFailure,
  validateOpenSportsUrl,
};
