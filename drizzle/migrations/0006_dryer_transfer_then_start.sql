ALTER TABLE public.dryer_holding_entries
  ADD COLUMN IF NOT EXISTS transferred_at timestamptz;

COMMENT ON COLUMN public.dryer_holding_entries.transferred_at IS
  'When the paddy physically reached the dryer (Transfer Complete). The entry stays open until a dryer run starts and closes it.';

-- Process and variety of everything currently waiting in a dryer.
CREATE OR REPLACE FUNCTION public.dryer_holding_metadata(p_dryer_id uuid, p_include_holding_id uuid DEFAULT NULL)
RETURNS TABLE(process text, variety text)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT string_agg(DISTINCT src.process, ', '), string_agg(DISTINCT src.variety, ', ')
  FROM (
    SELECT
      COALESCE(NULLIF(trim(batch.process), ''), issue.process) AS process,
      NULLIF(trim(batch.variety), '') AS variety
    FROM public.dryer_holding_entries AS holding
    JOIN public.plant_batch_source_allocations AS allocation
      ON allocation.plant_batch_id = holding.plant_batch_id
    LEFT JOIN public.paddy_batches AS batch
      ON batch.id = allocation.source_batch_id
    LEFT JOIN LATERAL (
      SELECT NULLIF(trim(i.process), '') AS process
      FROM public.paddy_issued_for_production AS i
      WHERE (i.id = allocation.source_issue_id OR i.batch_id = allocation.source_batch_id)
        AND COALESCE(i.is_deleted, false) = false
        AND NULLIF(trim(i.process), '') IS NOT NULL
      ORDER BY (i.id IS NOT DISTINCT FROM allocation.source_issue_id) DESC, i.issued_at DESC
      LIMIT 1
    ) AS issue ON true
    WHERE holding.dryer_id = p_dryer_id
      AND holding.status = 'open'
      AND (holding.transferred_at IS NOT NULL OR holding.id = p_include_holding_id)
  ) AS src;
$function$;

REVOKE EXECUTE ON FUNCTION public.dryer_holding_metadata(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dryer_holding_metadata(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.complete_clean_dryer_transfer(p_holding_entry_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_holding record;
  v_allocation record;
  v_source_quantity numeric;
  v_total_quantity numeric := 0;
  v_process text;
  v_variety text;
BEGIN
  SELECT holding.* INTO v_holding
  FROM public.dryer_holding_entries AS holding
  WHERE holding.id = p_holding_entry_id
    AND holding.status = 'open'
    AND holding.transferred_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dryer holding entry not found or already completed';
  END IF;

  PERFORM 1 FROM public.storage_places
  WHERE id = v_holding.dryer_id AND type = 'dryer'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dryer not found'; END IF;

  FOR v_allocation IN
    SELECT allocation.source_silo_id, allocation.quantity
    FROM public.plant_batch_source_allocations AS allocation
    WHERE allocation.plant_batch_id = v_holding.plant_batch_id
    ORDER BY allocation.created_at, allocation.id
  LOOP
    SELECT place.quantity INTO v_source_quantity
    FROM public.storage_places AS place
    WHERE place.id = v_allocation.source_silo_id
      AND place.type IN ('paddy_silo', 'mill_paddy_silo')
    FOR UPDATE;
    IF NOT FOUND OR COALESCE(v_source_quantity, 0) < v_allocation.quantity THEN
      RAISE EXCEPTION 'Source silo does not have enough quantity';
    END IF;
    UPDATE public.storage_places
    SET quantity = quantity - v_allocation.quantity,
        activity_status = 'holding'
    WHERE id = v_allocation.source_silo_id;
    v_total_quantity := v_total_quantity + v_allocation.quantity;
  END LOOP;

  IF v_total_quantity <= 0 OR v_total_quantity <> v_holding.quantity THEN
    RAISE EXCEPTION 'Holding quantity does not match source allocations';
  END IF;

  SELECT meta.process, meta.variety INTO v_process, v_variety
  FROM public.dryer_holding_metadata(v_holding.dryer_id, v_holding.id) AS meta;

  UPDATE public.storage_places
  SET quantity = COALESCE(quantity, 0) + v_total_quantity,
      activity_status = 'holding',
      drying_status = 'holding',
      loading_process = COALESCE(v_process, loading_process),
      loading_variety = COALESCE(v_variety, loading_variety)
  WHERE id = v_holding.dryer_id;

  UPDATE public.dryer_holding_entries
  SET transferred_at = now()
  WHERE id = v_holding.id;

  INSERT INTO public.storage_activity_events(
    physical_place_id, event_type, workflow_type, workflow_id,
    quantity, unit, source_place_id, destination_place_id, event_at, metadata, created_by
  )
  SELECT v_holding.dryer_id, 'loaded', 'issue_to_dryer', v_holding.id,
    v_total_quantity, 'qtl', allocation.source_silo_id, v_holding.dryer_id,
    now(), jsonb_build_object(
      'plant_batch_id', v_holding.plant_batch_id,
      'holding_entry_id', v_holding.id,
      'lifecycle_version', 'clean_v1'
    ), auth.uid()
  FROM public.plant_batch_source_allocations AS allocation
  WHERE allocation.plant_batch_id = v_holding.plant_batch_id;

  RETURN true;
END;
$function$;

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

  v_run_id := gen_random_uuid();
  v_batch_number := nextval('public.dried_plant_batch_seq');
  SELECT COALESCE(MAX(run_number), 0) + 1 INTO v_run_number
  FROM public.dryer_runs
  WHERE dryer_id = p_dryer_id;

  INSERT INTO public.dryer_runs(
    id, dryer_id, started_at, run_number, batch_number,
    target_duration_seconds, lifecycle_version
  ) VALUES (
    v_run_id, p_dryer_id, v_event_at, v_run_number, v_batch_number,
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

CREATE OR REPLACE FUNCTION public.write_transaction_audit(p_record_type text, p_record_id uuid, p_action text, p_entity text, p_summary text, p_old_values jsonb DEFAULT NULL::jsonb, p_new_values jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id UUID;
  v_user_email TEXT;
  v_user_roles TEXT[];
BEGIN
  v_user_id := auth.uid();
  SELECT email INTO v_user_email FROM auth.users WHERE id = v_user_id;
  SELECT ARRAY_AGG(role::text) INTO v_user_roles FROM public.user_roles WHERE user_id = v_user_id;

  INSERT INTO public.transaction_audit_log(
    record_type, record_id, action, entity, summary,
    old_values, new_values, actor_id, actor_email, actor_roles
  ) VALUES (
    p_record_type, p_record_id, p_action, p_entity, p_summary,
    p_old_values, p_new_values, v_user_id, v_user_email, v_user_roles
  );
END;
$function$;

-- Backfill the new column: every closed entry had its transfer completed.
UPDATE public.dryer_holding_entries
SET transferred_at = COALESCE(closed_at, entered_at)
WHERE status = 'closed' AND transferred_at IS NULL;

-- Entries closed by Transfer Complete but never taken into a dryer run are still waiting in the dryer.
UPDATE public.dryer_holding_entries AS holding
SET status = 'open', closed_at = NULL
WHERE holding.status = 'closed'
  AND NOT EXISTS (
    SELECT 1
    FROM public.dried_plant_batch_sources AS source
    JOIN public.dryer_runs AS run ON run.id = source.dryer_run_id
    WHERE source.plant_batch_id = holding.plant_batch_id
      AND run.dryer_id = holding.dryer_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.dryer_runs AS run
    WHERE run.dryer_id = holding.dryer_id AND run.plant_batch_id = holding.plant_batch_id
  );

UPDATE public.storage_places AS place
SET loading_process = COALESCE(meta.process, place.loading_process),
    loading_variety = COALESCE(meta.variety, place.loading_variety)
FROM (
  SELECT dryer.id, m.process, m.variety
  FROM public.storage_places AS dryer
  CROSS JOIN LATERAL public.dryer_holding_metadata(dryer.id, NULL) AS m
  WHERE dryer.type = 'dryer'
) AS meta
WHERE place.id = meta.id
  AND (meta.process IS NOT NULL OR meta.variety IS NOT NULL);