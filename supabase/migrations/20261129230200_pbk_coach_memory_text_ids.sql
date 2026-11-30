-- Match the bridge's coaching IDs while preserving existing UUID values.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'coach_memory'
      AND column_name = 'id'
      AND data_type = 'uuid'
  ) THEN
    ALTER TABLE public.coach_memory ALTER COLUMN id DROP DEFAULT;
    ALTER TABLE public.coach_memory ALTER COLUMN id TYPE TEXT USING id::text;
    ALTER TABLE public.coach_memory ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
  END IF;
END;
$$;
