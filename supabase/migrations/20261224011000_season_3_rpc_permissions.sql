-- The current shop and Trough functions grant authenticated access but kept
-- PostgreSQL's default PUBLIC execute privilege. Keep account reads and
-- purchases behind the same boundary as the new season endpoints.
REVOKE ALL ON FUNCTION public.my_drives() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.daily_shop() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.buy_hat(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_drives() TO authenticated;
GRANT EXECUTE ON FUNCTION public.daily_shop() TO authenticated;
GRANT EXECUTE ON FUNCTION public.buy_hat(text) TO authenticated;
