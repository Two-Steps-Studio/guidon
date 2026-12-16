-- Whiteboard rows keep `updated_at` current like the other modules' tables,
-- so Guidon Desktop's copy of a project (lib/desktop-sync) can fetch only
-- the notes and arrows changed since its last sync. Before this, a moved or
-- edited note kept its first `updated_at`.
BEGIN;

DROP TRIGGER IF EXISTS update_whiteboards_updated_at ON public.whiteboards;
CREATE TRIGGER update_whiteboards_updated_at BEFORE UPDATE ON public.whiteboards
  FOR EACH ROW EXECUTE FUNCTION private.update_updated_at_column();

DROP TRIGGER IF EXISTS update_whiteboard_elements_updated_at ON public.whiteboard_elements;
CREATE TRIGGER update_whiteboard_elements_updated_at BEFORE UPDATE ON public.whiteboard_elements
  FOR EACH ROW EXECUTE FUNCTION private.update_updated_at_column();

DROP TRIGGER IF EXISTS update_whiteboard_edges_updated_at ON public.whiteboard_edges;
CREATE TRIGGER update_whiteboard_edges_updated_at BEFORE UPDATE ON public.whiteboard_edges
  FOR EACH ROW EXECUTE FUNCTION private.update_updated_at_column();

COMMIT;
