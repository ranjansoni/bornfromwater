-- Reviewed gallery order: move the fourth photo first only while the original gallery is unchanged.
UPDATE catalog_products
SET images = jsonb_build_array(images->3) || (images - 3), version = version + 1, updated_at = now()
WHERE slug = 'rosewater-pearl'
  AND images = '[{"src":"/products/rosewater-pearl/04-cropped-enhanced.jpg","kind":"photo"},{"src":"/products/rosewater-pearl/02-enhanced.jpg","kind":"photo"},{"src":"/products/rosewater-pearl/03-no-necklace.png","kind":"photo"},{"src":"/products/rosewater-pearl/05-enhanced.jpg","kind":"photo"},{"src":"/products/rosewater-pearl/06-enhanced.jpg","kind":"photo"},{"src":"/products/rosewater-pearl/07-enhanced.jpg","kind":"photo"},{"src":"/products/rosewater-pearl/08-enhanced.jpg","kind":"photo"},{"src":"/products/rosewater-pearl/09-enhanced.jpg","kind":"photo"},{"src":"/products/rosewater-pearl/10-enhanced.jpg","kind":"photo"}]'::jsonb;
