-- Guidon Desktop signs in to a cloud or self-hosted Guidon the way the mobile
-- app does (068): the real sign-in page, a one-time code, PKCE. The code now
-- says which app asked, so the key it is traded for is that app's: name,
-- scopes, and only the mobile app's key may delete the account
-- (lib/auth/mobile-login-core.ts). Existing codes are the mobile app's.
BEGIN;

ALTER TABLE public.mobile_auth_codes
  ADD COLUMN IF NOT EXISTS client text NOT NULL DEFAULT 'mobile'
  CHECK (client IN ('mobile', 'desktop'));

COMMIT;
