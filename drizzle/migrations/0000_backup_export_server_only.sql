CREATE OR REPLACE FUNCTION public.export_master_reset_backup()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_table record;
  v_columns text;
  v_statements text;
  v_backup text := '-- Mill Operations backup generated at ' || now() || E'\n\n';
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' AND NOT public.is_owner(auth.uid()) THEN
    RAISE EXCEPTION 'Only the owner can download a master reset backup';
  END IF;

  v_backup := v_backup || 'BEGIN;' || E'\n\n';

  FOR v_table IN
    SELECT c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relname NOT LIKE 'spatial_%'
      AND c.relname NOT IN ('schema_migrations')
    ORDER BY c.relname
  LOOP
    SELECT string_agg(format('%I', a.attname), ', ' ORDER BY a.attnum)
    INTO v_columns
    FROM pg_attribute a
    WHERE a.attrelid = format('public.%I', v_table.table_name)::regclass
      AND a.attnum > 0
      AND NOT a.attisdropped;

    EXECUTE format(
      'SELECT string_agg(''INSERT INTO public.%I (%s) VALUES ('' || values_sql || '')'', E''\n'' ORDER BY row_number)
       FROM (
         SELECT row_number() OVER () AS row_number,
                (SELECT string_agg(
                   CASE WHEN pair.value IS NULL THEN ''NULL'' ELSE quote_literal(pair.value) END,
                   '', '' ORDER BY attrs.attnum
                 )
                 FROM jsonb_each_text(to_jsonb(row_data)) pair
                 JOIN pg_attribute attrs
                   ON attrs.attrelid = %L::regclass
                  AND attrs.attname = pair.key
                ) AS values_sql
         FROM public.%I row_data
       ) rows_sql',
      v_table.table_name, v_columns,
      format('public.%I', v_table.table_name), v_table.table_name
    ) INTO v_statements;

    IF v_statements IS NOT NULL THEN
      v_backup := v_backup || '-- ' || v_table.table_name || E'\n' || v_statements || E'\n\n';
    END IF;
  END LOOP;

  v_backup := v_backup || 'COMMIT;' || E'\n';
  RETURN v_backup;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.export_master_reset_backup() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.export_master_reset_backup() TO service_role;