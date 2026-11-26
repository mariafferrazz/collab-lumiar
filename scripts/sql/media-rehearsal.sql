\set ON_ERROR_STOP on

BEGIN;
SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;
SET CONSTRAINTS ALL DEFERRED;

DO $$
DECLARE
  actor_id uuid;
  artist_a constant uuid := '11111111-1111-4111-8111-111111111111';
  artist_b constant uuid := '11111111-1111-4111-8111-222222222222';
  product_a constant uuid := '22222222-2222-4222-8222-111111111111';
  product_b constant uuid := '22222222-2222-4222-8222-222222222222';
  asset_product constant uuid := '33333333-3333-4333-8333-111111111111';
  asset_product_cross constant uuid := '33333333-3333-4333-8333-121212121212';
  asset_artist constant uuid := '33333333-3333-4333-8333-222222222222';
  image_product constant uuid := '44444444-4444-4444-8444-111111111111';
  image_cross constant uuid := '44444444-4444-4444-8444-222222222222';
  checksum constant text := repeat('a', 64);
BEGIN
  SELECT id INTO actor_id
  FROM "user"
  WHERE role = 'ADMIN'
  ORDER BY created_at
  LIMIT 1;
  IF actor_id IS NULL THEN
    RAISE EXCEPTION 'ADMIN restaurado ausente no ensaio';
  END IF;

  INSERT INTO artists (id, artistic_name, biography)
  VALUES
    (artist_a, 'Artista sintético A', 'Somente ensaio transacional.'),
    (artist_b, 'Artista sintético B', 'Somente ensaio transacional.');

  INSERT INTO products (
    id, name, slug, description, artist_id, material,
    production_technique, price_in_cents
  ) VALUES
    (
      product_a, 'Produto sintético A', 'produto-sintetico-a',
      'Somente ensaio transacional.', artist_a, 'Material sintético',
      'Técnica sintética', 1000
    ),
    (
      product_b, 'Produto sintético B', 'produto-sintetico-b',
      'Somente ensaio transacional.', artist_b, 'Material sintético',
      'Técnica sintética', 1000
    );

  BEGIN
    INSERT INTO media_assets (
      product_id, artist_id, status, original_object_key,
      original_content_type, original_size_bytes, original_width,
      original_height, original_sha256, idempotency_key, created_by_user_id
    ) VALUES (
      product_a, artist_a, 'ready', 'private/invalid/both-owners',
      'image/png', 128, 640, 480, checksum, 'invalid-both-owners', actor_id
    );
    RAISE EXCEPTION 'media_assets_exactly_one_owner não rejeitou dois donos';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  UPDATE products
  SET publication_status = 'published', published_at = now()
  WHERE id = product_a;
  BEGIN
    PERFORM collab_assert_product_media_publishable(product_a);
    RAISE EXCEPTION 'publicação sem mídia pronta não foi recusada';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'published product requires a ready primary media asset' THEN
      RAISE;
    END IF;
  END;
  UPDATE products
  SET publication_status = 'draft', published_at = NULL
  WHERE id = product_a;

  INSERT INTO media_assets (
    id, product_id, status, original_object_key, original_content_type,
    original_size_bytes, original_width, original_height, original_sha256,
    idempotency_key, created_by_user_id
  ) VALUES (
    asset_product, product_a, 'ready',
    'private/product/a/original', 'image/png', 128, 640, 480,
    checksum, 'product-a-idempotency', actor_id
  );

  INSERT INTO media_variants (
    media_asset_id, kind, object_key, content_type,
    size_bytes, width, height, sha256
  )
  SELECT
    asset_product,
    kind::media_variant_kind,
    'private/product/a/' || kind || '.webp',
    'image/webp', 96, 320, 240, checksum
  FROM unnest(ARRAY['admin_thumbnail', 'card', 'gallery', 'large']) kind;

  INSERT INTO product_images (
    id, product_id, file_path, alt_text, display_order, is_primary
  ) VALUES (
    image_product, product_a, 'private/product/a/gallery.webp',
    'Imagem sintética A', 0, true
  );
  INSERT INTO product_media_links (product_image_id, media_asset_id)
  VALUES (image_product, asset_product);

  UPDATE products
  SET publication_status = 'published', published_at = now()
  WHERE id = product_a;
  PERFORM collab_assert_product_media_publishable(product_a);
  UPDATE products
  SET publication_status = 'draft', published_at = NULL
  WHERE id = product_a;

  BEGIN
    INSERT INTO product_images (
      product_id, file_path, alt_text, display_order, is_primary
    ) VALUES (
      product_a, 'private/product/a/other.webp', 'Outra imagem', 1, true
    );
    RAISE EXCEPTION 'imagem principal duplicada não foi recusada';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO media_assets (
      product_id, status, original_object_key, original_content_type,
      original_size_bytes, original_width, original_height, original_sha256,
      idempotency_key, created_by_user_id
    ) VALUES (
      product_b, 'ready', 'private/product/b/duplicate-idempotency',
      'image/png', 128, 640, 480, checksum,
      'product-a-idempotency', actor_id
    );
    RAISE EXCEPTION 'idempotência por ator não foi protegida';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  INSERT INTO product_images (
    id, product_id, file_path, alt_text, display_order, is_primary
  ) VALUES (
    image_cross, product_b, 'private/product/b/cross.webp',
    'Vínculo cruzado sintético', 0, true
  );
  INSERT INTO media_assets (
    id, product_id, status, original_object_key, original_content_type,
    original_size_bytes, original_width, original_height, original_sha256,
    idempotency_key, created_by_user_id
  ) VALUES (
    asset_product_cross, product_a, 'ready',
    'private/product/a/cross-owner', 'image/png', 128, 640, 480,
    checksum, 'product-a-cross-owner', actor_id
  );
  BEGIN
    INSERT INTO product_media_links (product_image_id, media_asset_id)
    VALUES (image_cross, asset_product_cross);
    SET CONSTRAINTS product_media_links_validate_media IMMEDIATE;
    RAISE EXCEPTION 'vínculo de produto com dono divergente não foi recusado';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'product media ownership mismatch' THEN
      RAISE;
    END IF;
  END;

  INSERT INTO media_assets (
    id, artist_id, status, original_object_key, original_content_type,
    original_size_bytes, original_width, original_height, original_sha256,
    idempotency_key, created_by_user_id
  ) VALUES (
    asset_artist, artist_a, 'ready', 'private/artist/a/original',
    'image/png', 128, 640, 480, checksum,
    'artist-a-idempotency', actor_id
  );
  BEGIN
    INSERT INTO artist_images (artist_id, media_asset_id, role, alt_text)
    VALUES (artist_b, asset_artist, 'profile', 'Perfil cruzado sintético');
    SET CONSTRAINTS artist_images_validate_ownership IMMEDIATE;
    RAISE EXCEPTION 'vínculo de artista com dono divergente não foi recusado';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'artist media ownership mismatch' THEN
      RAISE;
    END IF;
  END;

  UPDATE media_assets
  SET status = 'delete_pending', retention_until = now() + interval '7 days'
  WHERE id = asset_product;
  UPDATE products
  SET publication_status = 'published', published_at = now()
  WHERE id = product_a;
  BEGIN
    PERFORM collab_assert_product_media_publishable(product_a);
    RAISE EXCEPTION 'mídia pendente de exclusão permaneceu publicável';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END;
$$;

ROLLBACK;
