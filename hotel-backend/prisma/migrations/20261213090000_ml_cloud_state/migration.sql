BEGIN;
CREATE TABLE public.ml_cloud_state (
  id integer PRIMARY KEY CHECK (id = 1),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  state jsonb NOT NULL,
  updated_at timestamptz(6) NOT NULL DEFAULT now()
);
ALTER TABLE public.ml_cloud_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ml_cloud_state FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, UPDATE ON public.ml_cloud_state TO service_role;
INSERT INTO public.ml_cloud_state(id,state) VALUES (1,'{"files":{},"current":null,"history":[]}'::jsonb);
COMMIT;
