-- Two-step sign-in: a code from an authenticator app after the password (or
-- Google/Discord). On Supabase the app's secret lives in Supabase Auth
-- (auth.mfa_factors) and only the recovery code is kept here; self-hosted
-- keeps both, the secret encrypted by the server (lib/auth/two-factor.ts).
BEGIN;

CREATE TABLE IF NOT EXISTS public.two_factor (
    user_id          uuid        PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    secret_encrypted text,
    -- null while the person is still setting it up.
    enabled_at       timestamptz,
    -- Time step of the last accepted code: each code works once.
    last_step        bigint      NOT NULL DEFAULT 0,
    recovery_hash    text
);
ALTER TABLE public.two_factor ENABLE ROW LEVEL SECURITY;
-- Server only, no policies: not even the owner reads or removes it directly.
REVOKE ALL ON public.two_factor FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.two_factor TO service_role;

-- On Supabase a password alone already gets a session that can call the Data
-- API directly, past the app's own pages. PostgREST runs this before every
-- request: a session without its second step gets nothing. Tokens the server
-- signs for API keys carry no `aal` and are not affected.
CREATE OR REPLACE FUNCTION public.require_second_factor()
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    pending boolean;
BEGIN
    IF COALESCE(auth.jwt() ->> 'aal', '') <> 'aal1' OR to_regclass('auth.mfa_factors') IS NULL THEN
        RETURN;
    END IF;
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM auth.mfa_factors WHERE user_id = $1 AND status::text = ''verified'')'
        INTO pending USING auth.uid();
    IF pending THEN
        RAISE SQLSTATE 'PT401' USING MESSAGE = 'Two-step sign-in is not finished.';
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.require_second_factor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.require_second_factor() TO anon, authenticated, service_role;

DO $$
BEGIN
    -- Fails here, not on every request, if this role can't read the factors.
    IF to_regclass('auth.mfa_factors') IS NOT NULL THEN
        EXECUTE 'SELECT 1 FROM auth.mfa_factors LIMIT 1';
    END IF;
    -- PostgREST's own login role; plain PostgreSQL doesn't have it.
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN
        ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.require_second_factor';
    END IF;
END;
$$;

COMMIT;

NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';
