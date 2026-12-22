import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import {
  STOCK_PROVIDERS,
  StockImagesError,
  clearBackdropCache,
  searchBackdrops,
  stockStatus,
} from './stockImages.mjs';

const PEXELS_KEY = 'pexels-test-key-0123456789';
const UNSPLASH_KEY = 'unsplash-test-key-0123456789';

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function pexelsPayload() {
  return {
    photos: [
      {
        id: 17271985,
        width: 3840,
        height: 2160,
        url: 'https://www.pexels.com/photo/modern-room-design-17271985/',
        photographer: 'Alex Room',
        photographer_url: 'https://www.pexels.com/@alex-room',
        avg_color: '#3A4A5B',
        alt: 'A warm room with a couch',
        src: {
          large2x: 'https://images.pexels.com/photos/17271985/large2x.jpeg',
          large: 'https://images.pexels.com/photos/17271985/large.jpeg',
          medium: 'https://images.pexels.com/photos/17271985/medium.jpeg',
          original: 'https://images.pexels.com/photos/17271985/original.jpeg',
        },
      },
      {
        id: 42,
        width: 1200,
        height: 800,
        url: 'https://www.pexels.com/photo/second-42/',
        photographer: 'Second Shooter',
        photographer_url: 'https://www.pexels.com/@second',
        avg_color: 'not-a-color',
        src: {
          large: 'https://images.pexels.com/photos/42/large.jpeg',
        },
      },
      {
        id: 99,
        photographer: 'No Source',
        src: {},
      },
    ],
  };
}

function stubFetch(responder) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return responder(String(url), options, calls.length);
  };
  return { fetchImpl, calls };
}

beforeEach(() => {
  clearBackdropCache();
});

test('STOCK_PROVIDERS lists pexels and unsplash', () => {
  assert.deepEqual(STOCK_PROVIDERS, ['pexels', 'unsplash']);
});

test('stockStatus reads env keys only and never returns key values', () => {
  assert.deepEqual(stockStatus({}), { pexels: false, unsplash: false });
  assert.deepEqual(stockStatus({ PEXELS_API_KEY: '   ', UNSPLASH_ACCESS_KEY: '' }), { pexels: false, unsplash: false });
  const status = stockStatus({ PEXELS_API_KEY: 'secret-a', UNSPLASH_ACCESS_KEY: 'secret-b' });
  assert.deepEqual(status, { pexels: true, unsplash: true });
  assert.equal(JSON.stringify(status).includes('secret'), false);
});

test('Pexels search sends the query, page size, orientation and bearer key, then maps photos', async () => {
  const { fetchImpl, calls } = stubFetch(() => jsonResponse(pexelsPayload()));
  const result = await searchBackdrops('  Cozy   Room  ', {
    perPage: 4,
    orientation: 'landscape',
    fetchImpl,
    env: { PEXELS_API_KEY: PEXELS_KEY },
  });

  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, 'https://api.pexels.com/v1/search');
  assert.equal(url.searchParams.get('query'), 'Cozy Room');
  assert.equal(url.searchParams.get('per_page'), '4');
  assert.equal(url.searchParams.get('orientation'), 'landscape');
  assert.equal(calls[0].options.headers.Authorization, PEXELS_KEY);
  assert.ok(calls[0].options.signal instanceof AbortSignal);

  assert.equal(result.provider, 'pexels');
  assert.equal(result.query, 'Cozy Room');
  assert.equal(result.photos.length, 2, 'a photo with no usable source is skipped');
  assert.deepEqual(result.photos[0], {
    id: 'pexels-17271985',
    provider: 'pexels',
    alt: 'A warm room with a couch',
    width: 3840,
    height: 2160,
    thumbUrl: 'https://images.pexels.com/photos/17271985/medium.jpeg',
    imageUrl: 'https://images.pexels.com/photos/17271985/large2x.jpeg',
    photographer: 'Alex Room',
    photographerUrl: 'https://www.pexels.com/@alex-room',
    pageUrl: 'https://www.pexels.com/photo/modern-room-design-17271985/',
    accent: '#3a4a5b',
  });
  // Fallbacks: large image, medium falls back to large, alt falls back to the
  // photographer, and a bad accent color becomes the default plum.
  assert.equal(result.photos[1].imageUrl, 'https://images.pexels.com/photos/42/large.jpeg');
  assert.equal(result.photos[1].thumbUrl, 'https://images.pexels.com/photos/42/large.jpeg');
  assert.equal(result.photos[1].alt, 'Second Shooter');
  assert.equal(result.photos[1].accent, '#3a2340');
  assert.equal(JSON.stringify(result).includes(PEXELS_KEY), false, 'no key in the result');
});

test('perPage and orientation are clamped and validated', async () => {
  const first = stubFetch(() => jsonResponse({ photos: [] }));
  await searchBackdrops('harbor', { perPage: 99, orientation: 'portrait', fetchImpl: first.fetchImpl, env: { PEXELS_API_KEY: PEXELS_KEY } });
  assert.equal(new URL(first.calls[0].url).searchParams.get('per_page'), '12');
  assert.equal(new URL(first.calls[0].url).searchParams.get('orientation'), 'portrait');

  clearBackdropCache();
  const second = stubFetch(() => jsonResponse({ photos: [] }));
  await searchBackdrops('harbor', { perPage: 0, orientation: 'squarish', fetchImpl: second.fetchImpl, env: { PEXELS_API_KEY: PEXELS_KEY } });
  assert.equal(new URL(second.calls[0].url).searchParams.get('per_page'), '1');

  clearBackdropCache();
  const third = stubFetch(() => jsonResponse({ photos: [] }));
  await searchBackdrops('harbor', { perPage: 'nonsense', fetchImpl: third.fetchImpl, env: { PEXELS_API_KEY: PEXELS_KEY } });
  assert.equal(new URL(third.calls[0].url).searchParams.get('per_page'), '6');

  const fourth = stubFetch(() => jsonResponse({ photos: [] }));
  await assert.rejects(
    searchBackdrops('harbor', { orientation: 'sideways', fetchImpl: fourth.fetchImpl, env: { PEXELS_API_KEY: PEXELS_KEY } }),
    (error) => error instanceof StockImagesError && error.status === 400 && error.code === 'BAD_QUERY',
  );
  assert.equal(fourth.calls.length, 0);
});

test('empty or control-only queries are rejected before any fetch', async () => {
  const { fetchImpl, calls } = stubFetch(() => jsonResponse({ photos: [] }));
  for (const query of ['', '   ', '\t\n', '\u0000\u0007', null, undefined, 42]) {
    await assert.rejects(
      searchBackdrops(query, { fetchImpl, env: { PEXELS_API_KEY: PEXELS_KEY } }),
      (error) => error instanceof StockImagesError && error.status === 400 && error.code === 'BAD_QUERY',
    );
  }
  assert.equal(calls.length, 0);
});

test('queries strip control characters, collapse spaces and cap at 80 characters', async () => {
  const { fetchImpl, calls } = stubFetch(() => jsonResponse({ photos: [] }));
  await searchBackdrops('  rose\u0000  garden\u0007at\tdusk  ', { fetchImpl, env: { PEXELS_API_KEY: PEXELS_KEY } });
  assert.equal(new URL(calls[0].url).searchParams.get('query'), 'rose garden at dusk');

  clearBackdropCache();
  const long = 'a'.repeat(120);
  const second = stubFetch(() => jsonResponse({ photos: [] }));
  const result = await searchBackdrops(long, { fetchImpl: second.fetchImpl, env: { PEXELS_API_KEY: PEXELS_KEY } });
  assert.equal(result.query.length, 80);
  assert.equal(new URL(second.calls[0].url).searchParams.get('query').length, 80);
});

test('no key gives a 409 NO_STOCK_KEY error and makes no request', async () => {
  const { fetchImpl, calls } = stubFetch(() => jsonResponse({ photos: [] }));
  await assert.rejects(
    searchBackdrops('harbor', { fetchImpl, env: {} }),
    (error) => error instanceof StockImagesError && error.status === 409 && error.code === 'NO_STOCK_KEY',
  );
  assert.equal(calls.length, 0);
});

test('a Pexels failure gives a 502 with the HTTP status only and no key or URL leakage', async () => {
  const { fetchImpl } = stubFetch(() => jsonResponse({ error: 'rate limited for ' + PEXELS_KEY }, 429));
  await assert.rejects(
    searchBackdrops('harbor', { fetchImpl, env: { PEXELS_API_KEY: PEXELS_KEY, UNSPLASH_ACCESS_KEY: UNSPLASH_KEY } }),
    (error) => {
      assert.ok(error instanceof StockImagesError);
      assert.equal(error.status, 502);
      assert.equal(error.code, 'UPSTREAM');
      assert.match(error.message, /429/);
      assert.equal(error.message.includes(PEXELS_KEY), false);
      assert.equal(error.message.includes('api.pexels.com'), false);
      assert.equal(error.message.includes('harbor'), false);
      return true;
    },
  );
});

test('a Pexels failure with an Unsplash key also present does not fall back', async () => {
  const { fetchImpl, calls } = stubFetch(() => jsonResponse({}, 500));
  await assert.rejects(
    searchBackdrops('harbor', { fetchImpl, env: { PEXELS_API_KEY: PEXELS_KEY, UNSPLASH_ACCESS_KEY: UNSPLASH_KEY } }),
    (error) => error instanceof StockImagesError && error.status === 502 && error.code === 'UPSTREAM',
  );
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).host, 'api.pexels.com');
});

test('a network failure or unreadable body gives a 502 UPSTREAM error', async () => {
  const failing = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(
    searchBackdrops('harbor', { fetchImpl: failing, env: { PEXELS_API_KEY: PEXELS_KEY } }),
    (error) => error instanceof StockImagesError && error.status === 502 && error.code === 'UPSTREAM',
  );
  const badBody = async () => new Response('<html>oops</html>', { status: 200 });
  await assert.rejects(
    searchBackdrops('harbor', { fetchImpl: badBody, env: { PEXELS_API_KEY: PEXELS_KEY } }),
    (error) => error instanceof StockImagesError && error.status === 502 && error.code === 'UPSTREAM',
  );
});

test('successful searches are cached, returned by copy, and clearBackdropCache resets the cache', async () => {
  const { fetchImpl, calls } = stubFetch(() => jsonResponse(pexelsPayload()));
  const env = { PEXELS_API_KEY: PEXELS_KEY };
  const first = await searchBackdrops('Harbor Lights', { fetchImpl, env });
  first.photos[0].alt = 'mutated by caller';
  const second = await searchBackdrops('harbor   lights', { fetchImpl, env });
  assert.equal(calls.length, 1, 'the second search is served from the cache');
  assert.equal(second.photos[0].alt, 'A warm room with a couch', 'cached photos are not shared by reference');

  // A different page size or orientation is a separate cache entry.
  await searchBackdrops('harbor lights', { perPage: 3, fetchImpl, env });
  await searchBackdrops('harbor lights', { orientation: 'portrait', fetchImpl, env });
  assert.equal(calls.length, 3);

  clearBackdropCache();
  await searchBackdrops('harbor lights', { fetchImpl, env });
  assert.equal(calls.length, 4);
});

test('failed searches are not cached', async () => {
  let attempt = 0;
  const fetchImpl = async () => {
    attempt += 1;
    return attempt === 1 ? jsonResponse({}, 503) : jsonResponse(pexelsPayload());
  };
  const env = { PEXELS_API_KEY: PEXELS_KEY };
  await assert.rejects(searchBackdrops('harbor', { fetchImpl, env }));
  const ok = await searchBackdrops('harbor', { fetchImpl, env });
  assert.equal(ok.photos.length, 2);
  assert.equal(attempt, 2);
});

test('Unsplash is used only when no Pexels key is set, with Client-ID auth and mapped fields', async () => {
  const { fetchImpl, calls } = stubFetch(() => jsonResponse({
    results: [
      {
        id: 'abc-123',
        width: 4000,
        height: 2600,
        color: '#112233',
        alt_description: 'Misty forest road',
        links: { html: 'https://unsplash.com/photos/abc-123' },
        user: { name: 'Rin Park', links: { html: 'https://unsplash.com/@rinpark' } },
        urls: {
          regular: 'https://images.unsplash.com/photo-1?w=1080',
          small: 'https://images.unsplash.com/photo-1?w=400',
          full: 'https://images.unsplash.com/photo-1?w=2000',
        },
      },
      {
        id: 'no-urls',
        user: { name: 'Nobody' },
        urls: {},
      },
    ],
  }));
  const result = await searchBackdrops('misty road', {
    perPage: 3,
    orientation: 'landscape',
    fetchImpl,
    env: { UNSPLASH_ACCESS_KEY: UNSPLASH_KEY },
  });

  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, 'https://api.unsplash.com/search/photos');
  assert.equal(url.searchParams.get('query'), 'misty road');
  assert.equal(url.searchParams.get('per_page'), '3');
  assert.equal(url.searchParams.get('orientation'), 'landscape');
  assert.equal(calls[0].options.headers.Authorization, `Client-ID ${UNSPLASH_KEY}`);

  assert.equal(result.provider, 'unsplash');
  assert.equal(result.photos.length, 1);
  assert.deepEqual(result.photos[0], {
    id: 'unsplash-abc-123',
    provider: 'unsplash',
    alt: 'Misty forest road',
    width: 4000,
    height: 2600,
    thumbUrl: 'https://images.unsplash.com/photo-1?w=400',
    imageUrl: 'https://images.unsplash.com/photo-1?w=1080',
    photographer: 'Rin Park',
    photographerUrl: 'https://unsplash.com/@rinpark',
    pageUrl: 'https://unsplash.com/photos/abc-123',
    accent: '#112233',
  });
  assert.equal(JSON.stringify(result).includes(UNSPLASH_KEY), false, 'no key in the result');
});

test('Pexels is preferred over Unsplash when both keys are set, and the provider is part of the cache key', async () => {
  const pexels = stubFetch(() => jsonResponse(pexelsPayload()));
  const both = { PEXELS_API_KEY: PEXELS_KEY, UNSPLASH_ACCESS_KEY: UNSPLASH_KEY };
  await searchBackdrops('harbor', { fetchImpl: pexels.fetchImpl, env: both });
  await searchBackdrops('harbor', { fetchImpl: pexels.fetchImpl, env: both });
  assert.equal(pexels.calls.length, 1);
  assert.equal(new URL(pexels.calls[0].url).host, 'api.pexels.com');

  const unsplash = stubFetch(() => jsonResponse({ results: [] }));
  const result = await searchBackdrops('harbor', { fetchImpl: unsplash.fetchImpl, env: { UNSPLASH_ACCESS_KEY: UNSPLASH_KEY } });
  assert.equal(unsplash.calls.length, 1, 'the Pexels cache entry does not answer an Unsplash search');
  assert.equal(result.provider, 'unsplash');
});

test('stockStatus accepts the UNSPLASH_API_KEY env name as an Unsplash fallback alias', () => {
  assert.deepEqual(stockStatus({ UNSPLASH_API_KEY: 'alias-key' }), { pexels: false, unsplash: true });
});
