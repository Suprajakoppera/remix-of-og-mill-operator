-- Total drying, boiling and steaming time for a list of batches, for the Plant and Silos screens.
CREATE OR REPLACE FUNCTION public.batch_process_summary(p_batch_ids uuid[])
RETURNS TABLE(batch_id uuid, dry_seconds bigint, boil_seconds bigint, steam_seconds bigint)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT ids.id, t.dry_seconds, t.boil_seconds, t.steam_seconds
  FROM unnest(COALESCE(p_batch_ids, ARRAY[]::uuid[])) AS ids(id)
  CROSS JOIN LATERAL public.batch_process_seconds(ids.id) AS t;
$function$;

REVOKE ALL ON FUNCTION public.batch_process_summary(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.batch_process_summary(uuid[]) TO authenticated, service_role;

-- Movement records also name the plant batch when paddy leaves a silo for a dryer or cooker.
CREATE OR REPLACE FUNCTION public.stamp_unload_ledger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_number integer;
  v_done text;
  v_process text;
  v_variety text;
BEGIN
  IF NEW.status <> 'unloaded' THEN
    RETURN NEW;
  END IF;

  IF NEW.unload_silo_id IS NULL THEN
    IF NEW.plant_batch_id IS NOT NULL AND NULLIF(trim(COALESCE(NEW.issued_group_key, '')), '') IS NULL THEN
      SELECT pb.plant_batch_number INTO v_number FROM public.plant_batches AS pb WHERE pb.id = NEW.plant_batch_id;
      IF v_number IS NOT NULL THEN
        NEW.issued_group_key := 'Plant Batch ' || v_number;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.cooked_plant_batch_id IS NOT NULL THEN
    SELECT COALESCE(cooker_batch.batch_number, cooked.batch_number),
           COALESCE(cooked.process_done, operation.process_done),
           NULLIF(trim(cooked.process), ''),
           NULLIF(NULLIF(NULLIF(trim(cooked.variety), ''), 'Unknown'), 'Mixed')
    INTO v_number, v_done, v_process, v_variety
    FROM public.cooked_plant_batches AS cooked
    LEFT JOIN public.cooker_operations AS operation ON operation.id = cooked.cooker_operation_id
    LEFT JOIN public.cooker_plant_batches AS cooker_batch ON cooker_batch.cooker_operation_id = cooked.cooker_operation_id
    WHERE cooked.id = NEW.cooked_plant_batch_id;
    NEW.issued_group_key := COALESCE(NULLIF(trim(NEW.issued_group_key), ''), 'Cooking Batch ' || COALESCE(v_number::text, '—'));
    NEW.process_done := COALESCE(NULLIF(trim(NEW.process_done), ''), public.format_process_done(NEW.cooked_plant_batch_id, v_done));
  ELSIF NEW.dried_plant_batch_id IS NOT NULL THEN
    SELECT batch.batch_number, NULLIF(trim(batch.process), ''), NULLIF(trim(batch.variety), '')
    INTO v_number, v_process, v_variety
    FROM public.dried_plant_batches AS batch
    WHERE batch.id = NEW.dried_plant_batch_id;
    NEW.issued_group_key := COALESCE(NULLIF(trim(NEW.issued_group_key), ''), 'Drying Batch ' || COALESCE(v_number::text, '—'));
    NEW.process_done := COALESCE(NULLIF(trim(NEW.process_done), ''), public.format_process_done(NEW.dried_plant_batch_id));
  END IF;

  NEW.process := COALESCE(NULLIF(trim(NEW.process), ''), v_process);
  NEW.variety := COALESCE(NULLIF(trim(NEW.variety), ''), v_variety);
  RETURN NEW;
END;
$function$;