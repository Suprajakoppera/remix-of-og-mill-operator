CREATE OR REPLACE FUNCTION public.start_dryer_load(p_dryer_id uuid, p_target_duration_seconds integer DEFAULT NULL::integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_run_id uuid;
  v_event_at timestamptz := now();
  v_total_quantity numeric;
  v_batch_number integer;
  v_run_number integer;
  v_plant_batch_id uuid;
BEGIN
  SELECT run.id INTO v_run_id
  FROM public.dryer_runs AS run
  WHERE run.dryer_id = p_dryer_id AND run.ended_at IS NULL
  ORDER BY run.started_at DESC
  LIMIT 1
  FOR UPDATE;
  IF v_run_id IS NOT NULL THEN
    RETURN v_run_id;
  END IF;

  PERFORM 1
  FROM public.storage_places
  WHERE id = p_dryer_id AND type = 'dryer'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dryer not found';
  END IF;

  PERFORM 1
  FROM public.dryer_holding_entries AS holding
  WHERE holding.dryer_id = p_dryer_id AND holding.status = 'open'
  FOR UPDATE;

  SELECT COALESCE(SUM(holding.quantity), 0)
  INTO v_total_quantity
  FROM public.dryer_holding_entries AS holding
  WHERE holding.dryer_id = p_dryer_id
    AND holding.status = 'open'
    AND holding.transferred_at IS NOT NULL;
  IF v_total_quantity <= 0 THEN
    IF EXISTS (
      SELECT 1 FROM public.dryer_holding_entries AS holding
      WHERE holding.dryer_id = p_dryer_id AND holding.status = 'open'
    ) THEN
      RAISE EXCEPTION 'Complete the transfer to this Dryer before starting it';
    END IF;
    RAISE EXCEPTION 'No open Plant Batch holdings for this Dryer';
  END IF;

  -- The run is filed under the first batch that reached the dryer; every batch is listed in its sources.
  SELECT holding.plant_batch_id INTO v_plant_batch_id
  FROM public.dryer_holding_entries AS holding
  WHERE holding.dryer_id = p_dryer_id
    AND holding.status = 'open'
    AND holding.transferred_at IS NOT NULL
  ORDER BY holding.transferred_at, holding.entered_at, holding.id
  LIMIT 1;

  v_run_id := gen_random_uuid();
  v_batch_number := nextval('public.dried_plant_batch_seq');
  SELECT COALESCE(MAX(run_number), 0) + 1 INTO v_run_number
  FROM public.dryer_runs
  WHERE dryer_id = p_dryer_id;

  INSERT INTO public.dryer_runs(
    id, dryer_id, plant_batch_id, started_at, run_number, batch_number,
    target_duration_seconds, lifecycle_version
  ) VALUES (
    v_run_id, p_dryer_id, v_plant_batch_id, v_event_at, v_run_number, v_batch_number,
    p_target_duration_seconds, 'clean_v1'
  );

  INSERT INTO public.dried_plant_batch_sources(
    dryer_run_id, plant_batch_id, source_quantity
  )
  SELECT v_run_id, holding.plant_batch_id, holding.quantity
  FROM public.dryer_holding_entries AS holding
  WHERE holding.dryer_id = p_dryer_id
    AND holding.status = 'open'
    AND holding.transferred_at IS NOT NULL;

  UPDATE public.analysis_records AS analysis
  SET processing_load_id = v_run_id
  WHERE analysis.plant_batch_id IN (
    SELECT holding.plant_batch_id
    FROM public.dryer_holding_entries AS holding
    WHERE holding.dryer_id = p_dryer_id
      AND holding.status = 'open'
      AND holding.transferred_at IS NOT NULL
  )
    AND EXISTS (
      SELECT 1
      FROM public.plant_batches AS plant_batch
      WHERE plant_batch.id = analysis.plant_batch_id
        AND plant_batch.lifecycle_version = 'clean_v1'
    )
    AND analysis.processing_load_id IS NULL
    AND analysis.analysis_scope <> 'combined';

  UPDATE public.dryer_holding_entries
  SET status = 'closed', closed_at = v_event_at
  WHERE dryer_id = p_dryer_id
    AND status = 'open'
    AND transferred_at IS NOT NULL;

  UPDATE public.storage_places
  SET activity_status = 'drying', dryer_operating_status = 'running'
  WHERE id = p_dryer_id;

  RETURN v_run_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_dryer_plant_batch(p_dryer_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_plant_batch_id uuid;
  v_drying_session_id text;
BEGIN
  -- A batch waiting in the dryer (issued through the holding flow) is the dryer's current batch.
  SELECT holding.plant_batch_id INTO v_plant_batch_id
  FROM public.dryer_holding_entries AS holding
  WHERE holding.dryer_id = p_dryer_id
    AND holding.status = 'open'
  ORDER BY (holding.transferred_at IS NULL), holding.transferred_at, holding.entered_at, holding.id
  LIMIT 1;

  IF v_plant_batch_id IS NOT NULL THEN
    RETURN v_plant_batch_id;
  END IF;

  SELECT pb.id INTO v_plant_batch_id
  FROM public.storage_places sp
  JOIN public.plant_batches pb
    ON pb.drying_session_id = sp.drying_session_id
  WHERE sp.id = p_dryer_id
  LIMIT 1;

  IF v_plant_batch_id IS NOT NULL THEN
    RETURN v_plant_batch_id;
  END IF;

  SELECT de.plant_batch_id INTO v_plant_batch_id
  FROM public.drying_events de
  WHERE de.dryer_id = p_dryer_id
    AND de.drying_session_id IS NOT NULL
    AND trim(de.drying_session_id) <> ''
  ORDER BY de.created_at DESC
  LIMIT 1;

  IF v_plant_batch_id IS NOT NULL THEN
    RETURN v_plant_batch_id;
  END IF;

  -- Fallback for stale assignment metadata: if a batch is still physically assigned to the dryer,
  -- the most recent dryer_runs record carries the real plant_batch_id even when
  -- storage_places.drying_session_id has been cleared.
  SELECT dr.plant_batch_id INTO v_plant_batch_id
  FROM public.dryer_runs dr
  WHERE dr.dryer_id = p_dryer_id
    AND dr.plant_batch_id IS NOT NULL
    AND (
      dr.ended_at IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.storage_places sp
        WHERE sp.id = p_dryer_id
          AND sp.quantity IS NOT NULL
          AND sp.quantity > 0
      )
    )
  ORDER BY dr.started_at DESC, dr.created_at DESC
  LIMIT 1;

  IF v_plant_batch_id IS NOT NULL THEN
    RETURN v_plant_batch_id;
  END IF;

  SELECT sp.drying_session_id INTO v_drying_session_id
  FROM public.storage_places sp
  WHERE sp.id = p_dryer_id;

  IF v_drying_session_id IS NULL OR trim(v_drying_session_id) = '' THEN
    RETURN NULL;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.drying_events de
    WHERE de.dryer_id = p_dryer_id
      AND de.drying_session_id IS NOT NULL
      AND trim(de.drying_session_id) <> ''
  ) THEN
    RETURN public.ensure_plant_batch_for_session(v_drying_session_id);
  END IF;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_dryer_process_cycle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_lineage_key text;
  v_cycle_number integer;
BEGIN
  v_lineage_key := public.resolve_process_lineage_key(
    COALESCE(NEW.plant_batch_id, NEW.dried_plant_batch_id, NEW.id)
  );
  SELECT COALESCE(MAX(history.cycle_number), 0)
  INTO v_cycle_number
  FROM public.process_cycle_history history
  WHERE history.lineage_key = v_lineage_key
    AND history.process_type = 'dryer'
    AND history.dryer_run_id IN (
      SELECT run.id
      FROM public.dryer_runs run
      WHERE run.dried_plant_batch_id = NEW.dried_plant_batch_id
    );

  IF v_cycle_number = 0 THEN
    SELECT COALESCE(MAX(history.cycle_number), 0) + 1
    INTO v_cycle_number
    FROM public.process_cycle_history history
    WHERE history.lineage_key = v_lineage_key
      AND history.process_type = 'dryer';
  END IF;

  UPDATE public.dryer_runs
  SET lineage_key = v_lineage_key,
      process_cycle_number = v_cycle_number
  WHERE id = NEW.id;
  INSERT INTO public.process_cycle_history(
    lineage_key, cycle_number, process_type, process_name,
    dryer_run_id, physical_place_id, started_at, ended_at
  ) VALUES (
    v_lineage_key, v_cycle_number, 'dryer', 'Dry',
    NEW.id, NEW.dryer_id, NEW.started_at, NEW.ended_at
  )
  ON CONFLICT (dryer_run_id) DO NOTHING;
  RETURN NEW;
END;
$function$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.dryer_runs)
     AND NOT EXISTS (SELECT 1 FROM public.dried_plant_batches) THEN
    PERFORM setval('public.dried_plant_batch_seq', 1, false);
  END IF;
END $$;