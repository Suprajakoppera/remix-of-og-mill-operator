CREATE OR REPLACE FUNCTION public.stop_dryer_run(p_dryer_id uuid)
 RETURNS TABLE(dried_plant_batch_id uuid, plant_batch_id uuid, dryer_id uuid, started_at timestamp with time zone, ended_at timestamp with time zone, run_number integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_run record;
  v_dried_batch_id uuid;
  v_ended_at timestamptz;
BEGIN
  SELECT dr.* INTO v_run
  FROM public.dryer_runs dr
  WHERE dr.dryer_id = p_dryer_id AND dr.ended_at IS NULL
  ORDER BY dr.started_at DESC LIMIT 1;

  IF v_run.id IS NULL THEN
    UPDATE public.storage_places sp SET dryer_operating_status = 'off' WHERE sp.id = p_dryer_id;
    RETURN QUERY SELECT NULL::uuid, NULL::uuid, p_dryer_id, NULL::timestamptz, NULL::timestamptz, NULL::integer;
    RETURN;
  END IF;

  v_dried_batch_id := v_run.dried_plant_batch_id;

  -- Column names are qualified because the function's output columns share them.
  UPDATE public.dryer_runs AS dr
  SET ended_at = now()
  WHERE dr.id = v_run.id
  RETURNING dr.ended_at INTO v_ended_at;

  IF v_dried_batch_id IS NOT NULL THEN
    UPDATE public.dried_plant_batches dpb
    SET completed_at = now(), status = 'completed', updated_at = now()
    WHERE dpb.id = v_dried_batch_id;
  END IF;

  UPDATE public.storage_places sp SET dryer_operating_status = 'off' WHERE sp.id = p_dryer_id;

  RETURN QUERY SELECT v_run.dried_plant_batch_id, v_run.plant_batch_id, v_run.dryer_id,
                     v_run.started_at, v_ended_at, v_run.run_number;
END;
$function$;