-- Keep the caller-scoped inbox readable. Authorized changes use the
-- notifications base table through the application server.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.vucat_notifications FROM authenticated;
