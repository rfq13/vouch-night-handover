import assert from 'node:assert/strict';
import test from 'node:test';
import { GET, POST } from './route.ts';

test('POST /handover returns 400 on malformed JSON and invalid fields', async () => {
  const badJson = await POST(
    new Request('http://localhost:3000/handover', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not-valid-json',
    }),
  );
  assert.equal(badJson.status, 400);

  const badDate = await POST(
    new Request('http://localhost:3000/handover', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        hotel: { id: 'h1', name: 'Test', timezone: '+08:00' },
        events: [],
        proseText: '',
        morningDate: '2026-99-99',
      }),
    }),
  );
  assert.equal(badDate.status, 400);

  const emptyFeed = await POST(
    new Request('http://localhost:3000/handover', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        hotel: { id: 'lumen-sg', name: 'Lumen Boutique Hotel', timezone: '+08:00' },
        events: [],
        proseText: '',
        morningDate: '2026-05-30',
      }),
    }),
  );
  assert.equal(emptyFeed.status, 200);
  const payload = await emptyFeed.json();
  assert.deepEqual(payload.items, []);
  assert.ok(payload.warnings.length >= 1);
});

test('GET /handover returns 405 Method Not Allowed', async () => {
  const res = await GET();
  assert.equal(res.status, 405);
});
