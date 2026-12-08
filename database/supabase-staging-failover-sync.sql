-- Supabase-only migration for the isolated REGAL HOMES staging failover path.
-- This does not touch public.listings or production failover tables.
CREATE TABLE IF NOT EXISTS private.staging_failover_sync_auth (
  singleton_id smallint PRIMARY KEY DEFAULT 1 CHECK (singleton_id = 1),
  secret_sha256 text NOT NULL CHECK (secret_sha256 ~ '^[0-9a-f]{64}$'),
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.staging_failover_sync_auth ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.staging_failover_sync_auth FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE private.staging_failover_sync_auth TO service_role;
INSERT INTO private.staging_failover_sync_auth(singleton_id, secret_sha256, enabled, updated_at)
SELECT 1, secret_sha256, true, now()
FROM public.failover_sync_auth
WHERE id=1 AND length(secret_sha256)=64
ON CONFLICT (singleton_id) DO UPDATE
SET secret_sha256=EXCLUDED.secret_sha256, enabled=true, updated_at=now();

CREATE OR REPLACE FUNCTION public.apply_staging_failover_snapshot_secure(
  p_source_database_id text, p_sync_id uuid, p_listings jsonb, p_translations jsonb,
  p_checksum text, p_secret_sha256 text, p_timestamp_ms bigint
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, private
AS $function$
DECLARE expected_secret text; auth_enabled boolean;
BEGIN
  IF p_timestamp_ms IS NULL OR abs((extract(epoch FROM clock_timestamp()) * 1000)::bigint - p_timestamp_ms) > 300000 THEN
    RAISE EXCEPTION 'staging_sync_timestamp_expired';
  END IF;
  SELECT secret_sha256, enabled INTO expected_secret, auth_enabled
  FROM private.staging_failover_sync_auth WHERE singleton_id=1;
  IF NOT coalesce(auth_enabled, false) OR expected_secret IS NULL OR p_secret_sha256 IS DISTINCT FROM expected_secret THEN
    RAISE EXCEPTION 'staging_sync_unauthorized';
  END IF;
  RETURN private.apply_staging_failover_snapshot(p_source_database_id, p_sync_id, p_listings, p_translations, p_checksum);
END;
$function$;
REVOKE ALL ON FUNCTION public.apply_staging_failover_snapshot_secure(text, uuid, jsonb, jsonb, text, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_staging_failover_snapshot_secure(text, uuid, jsonb, jsonb, text, text, bigint) TO service_role;
