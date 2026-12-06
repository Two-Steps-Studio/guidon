-- Serialize subscription Checkout per organization. The lock is short-lived,
-- service-role only, and tied to the Checkout Session and a random claim token
-- copied into Stripe metadata so unrelated/late subscription events cannot
-- release a newer claim.
BEGIN;

CREATE TABLE IF NOT EXISTS public.stripe_checkout_claims (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  claim_token uuid NOT NULL UNIQUE,
  checkout_session_id text UNIQUE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (checkout_session_id IS NULL OR checkout_session_id ~ '^cs_(test|live)_[A-Za-z0-9]+$')
);

ALTER TABLE public.stripe_checkout_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_checkout_claims FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stripe_checkout_claims TO service_role;

CREATE OR REPLACE FUNCTION public.platform_stripe_claim_checkout(
  p_organization_id uuid,
  p_claim_token uuid,
  p_expires_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_claimed boolean;
BEGIN
  IF p_expires_at <= clock_timestamp()
     OR p_expires_at > clock_timestamp() + interval '45 minutes' THEN
    RAISE EXCEPTION 'Invalid Stripe checkout claim expiry';
  END IF;

  INSERT INTO public.stripe_checkout_claims (organization_id, claim_token, expires_at)
  VALUES (p_organization_id, p_claim_token, p_expires_at)
  ON CONFLICT (organization_id) DO UPDATE
    SET claim_token = EXCLUDED.claim_token,
        checkout_session_id = NULL,
        expires_at = EXCLUDED.expires_at,
        created_at = clock_timestamp()
    WHERE public.stripe_checkout_claims.expires_at <= clock_timestamp()
  RETURNING true INTO v_claimed;

  RETURN COALESCE(v_claimed, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_stripe_bind_checkout(
  p_organization_id uuid,
  p_claim_token uuid,
  p_checkout_session_id text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_bound boolean;
BEGIN
  UPDATE public.stripe_checkout_claims
  SET checkout_session_id = p_checkout_session_id
  WHERE organization_id = p_organization_id
    AND claim_token = p_claim_token
    AND expires_at > clock_timestamp()
  RETURNING true INTO v_bound;
  RETURN COALESCE(v_bound, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_stripe_release_checkout_claim(
  p_organization_id uuid,
  p_claim_token uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_released boolean;
BEGIN
  DELETE FROM public.stripe_checkout_claims
  WHERE organization_id = p_organization_id AND claim_token = p_claim_token
  RETURNING true INTO v_released;
  RETURN COALESCE(v_released, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_stripe_release_checkout_session(
  p_checkout_session_id text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_released boolean;
BEGIN
  DELETE FROM public.stripe_checkout_claims
  WHERE checkout_session_id = p_checkout_session_id
  RETURNING true INTO v_released;
  RETURN COALESCE(v_released, false);
END;
$$;

REVOKE ALL ON FUNCTION public.platform_stripe_claim_checkout(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.platform_stripe_bind_checkout(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.platform_stripe_release_checkout_claim(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.platform_stripe_release_checkout_session(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.platform_stripe_claim_checkout(uuid, uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.platform_stripe_bind_checkout(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.platform_stripe_release_checkout_claim(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.platform_stripe_release_checkout_session(text) TO service_role;

COMMIT;
