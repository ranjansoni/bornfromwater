import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { publishMidnightTide } from '../scripts/publish-midnight-tide.mjs';
import { products } from '../src/lib/catalog-seed.ts';

test('Midnight Tide production release inserts the reviewed listing once and preserves owner edits and orders', async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL('../src/db/schema.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../src/db/migrations/006-product-catalog.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../src/db/migrations/007-pearl-drift.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../src/db/migrations/022-sole.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../src/db/migrations/023-ocean-whisper.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../src/db/migrations/024-tide-bloom.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../src/db/migrations/025-rosewater-pearl.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../src/db/migrations/026-rosewater-pearl-gallery.sql', import.meta.url), 'utf8'));
    const query = async text => (await db.query(text)).rows;
    const before = (await db.query('SELECT * FROM catalog_products ORDER BY slug')).rows;
    const env = { VERCEL_ENV: 'production', APP_URL: 'https://www.bornfromwater.ca', DATABASE_URL: 'test-only' };
    await publishMidnightTide(env, query);
    const ocean = (await db.query("SELECT * FROM catalog_products WHERE slug='midnight-tide'")).rows[0];
    const expected = products.find(p => p.slug === 'midnight-tide');
    assert.equal(ocean.price_cents, 5200);
    assert.equal(ocean.description, expected.description);
    assert.deepEqual(ocean.story, expected.story);
    assert.deepEqual(ocean.images, expected.images);
    assert.equal(ocean.images.length, 9);
    assert.deepEqual((await db.query("SELECT * FROM catalog_products WHERE slug!='midnight-tide' ORDER BY slug")).rows, before);
    await db.exec("UPDATE catalog_products SET name='Owner edited name', price_cents=5300 WHERE slug='midnight-tide'");
    await publishMidnightTide(env, query);
    assert.equal((await db.query("SELECT price_cents FROM catalog_products WHERE slug='midnight-tide'")).rows[0].price_cents, 5300);
    assert.equal((await db.query('SELECT count(*)::integer AS count FROM orders')).rows[0].count, 0);
  } finally { await db.close(); }
});

test('catalogue release never touches a database from preview or a mismatched production origin', async () => {
  const query = () => { throw new Error('Must not query this database'); };
  assert.deepEqual(await publishMidnightTide({ VERCEL_ENV: 'preview' }, query), { skipped: true });
  await assert.rejects(publishMidnightTide({ VERCEL_ENV: 'production', APP_URL: 'https://other.example', DATABASE_URL: 'test-only' }, query), /target/);
});
