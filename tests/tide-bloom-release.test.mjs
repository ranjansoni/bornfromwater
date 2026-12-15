import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { publishTideBloom } from '../scripts/publish-tide-bloom.mjs';
import { products } from '../src/lib/catalog-seed.ts';

test('Tide Bloom production release inserts the reviewed listing once and preserves owner edits and orders', async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL('../src/db/schema.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../src/db/migrations/006-product-catalog.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../src/db/migrations/007-pearl-drift.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../src/db/migrations/022-sole.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../src/db/migrations/023-ocean-whisper.sql', import.meta.url), 'utf8'));
    const query = async text => (await db.query(text)).rows;
    const before = (await db.query('SELECT * FROM catalog_products ORDER BY slug')).rows;
    const env = { VERCEL_ENV: 'production', APP_URL: 'https://www.bornfromwater.ca', DATABASE_URL: 'test-only' };
    await publishTideBloom(env, query);
    const ocean = (await db.query("SELECT * FROM catalog_products WHERE slug='tide-bloom'")).rows[0];
    const expected = products.find(p => p.slug === 'tide-bloom');
    assert.equal(ocean.price_cents, 4900);
    assert.equal(ocean.description, expected.description);
    assert.deepEqual(ocean.story, expected.story);
    assert.deepEqual(ocean.images, expected.images);
    assert.equal(ocean.images.length, 7);
    assert.deepEqual((await db.query("SELECT * FROM catalog_products WHERE slug!='tide-bloom' ORDER BY slug")).rows, before);
    await db.exec("UPDATE catalog_products SET name='Owner edited name', price_cents=5000 WHERE slug='tide-bloom'");
    await publishTideBloom(env, query);
    assert.equal((await db.query("SELECT price_cents FROM catalog_products WHERE slug='tide-bloom'")).rows[0].price_cents, 5000);
    assert.equal((await db.query('SELECT count(*)::integer AS count FROM orders')).rows[0].count, 0);
  } finally { await db.close(); }
});

test('catalogue release never touches a database from preview or a mismatched production origin', async () => {
  const query = () => { throw new Error('Must not query this database'); };
  assert.deepEqual(await publishTideBloom({ VERCEL_ENV: 'preview' }, query), { skipped: true });
  await assert.rejects(publishTideBloom({ VERCEL_ENV: 'production', APP_URL: 'https://other.example', DATABASE_URL: 'test-only' }, query), /target/);
});
