import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { neon } from '@neondatabase/serverless';

export async function publishRosewaterPearl(env, query) {
  // Preview builds must never provision products in a shared production database.
  if (env.VERCEL_ENV !== 'production') return { skipped: true };
  if (!['https://bornfromwater.ca', 'https://www.bornfromwater.ca'].includes(env.APP_URL?.replace(/\/$/, '')) || !env.DATABASE_URL) {
    throw new Error('The production catalogue target is not configured.');
  }
  const expected = await query("SELECT sku FROM catalog_products WHERE slug IN ('sole', 'pearl-drift')");
  if (!['BFW-SOLE', 'BFW-PEARL-DRIFT'].every(sku => expected.some(row => row.sku === sku))) {
    throw new Error('The production catalogue identity check failed.');
  }
  for (const file of ['025-rosewater-pearl.sql', '026-rosewater-pearl-gallery.sql']) {
    const migration = await readFile(new URL(`../src/db/migrations/${file}`, import.meta.url), 'utf8');
    await query(migration);
  }
  const rows = await query("SELECT slug FROM catalog_products WHERE slug = 'rosewater-pearl'");
  if (rows.length !== 1) throw new Error('Rosewater Pearl was not added to the catalogue.');
  return { skipped: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const result = await publishRosewaterPearl(env, (text) => neon(env.DATABASE_URL).query(text));
  console.log(result.skipped ? 'Catalogue release skipped outside production.' : 'Rosewater Pearl catalogue release verified.');
}
