<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- Imported screens (`src/routes/_authenticated/*`, `src/components/*`) reach data through the loosely typed `supabase` from `@/lib/db`; new code uses the typed client from `@/integrations/supabase/client`. Why: the imported code was written against an untyped client and typing 40k lines in one go would risk behaviour changes.
- `tsconfig.json` leaves `noUncheckedIndexedAccess`, `noPropertyAccessFromIndexSignature` and `exactOptionalPropertyTypes` off. Why: they match the settings the imported code was written under; the rest of strict mode stays on.
- Account management (create, delete, password, roles) lives in `src/lib/users-admin.functions.ts` server functions that re-check Owner on the server; the browser never calls the admin API. Why: the service key must stay on the server.
- Web Push is sent with the Web Crypto implementation in `src/lib/web-push.server.ts`, not the `web-push` package. Why: the server runtime is not Node. The server's push identity is derived from the `VAPID_KEY_SEED` secret; the browser fetches the public key from the server.
- Storage buckets are private; files are opened through short-lived signed links (`src/components/proof-link.tsx`, `godown-photo-input.tsx`). Why: payment proofs and godown photos must not be public.
- `.lovable/migrate-external-project/` holds the import checklist (`ledger.json`) and the SQL the database was built from; the original 224 migration files are not replayed. Why: they do not apply in filename order.
- A batch's earlier drying and cooking stages (runs, times, analysis) are read through the `batch_history` database function and shown with `src/components/batch-history.tsx`; screens do not rebuild that lineage themselves. Why: the paddy can be dried and cooked any number of times, and one walk of the lineage keeps every screen in agreement.
- Boilers are `storage_places` of type `boiler` that reuse the cooker tables, database functions and `CookerWorkflow` (`equipment="boiler"`); wording and the recorded process come from `src/lib/cooker-equipment.ts`. Why: a boiler runs the same steps as a cooker and only differs in what it does (boil vs steam), so one implementation keeps both in step.
- One-tap badge lists live in the `badge_presets` table and are read through `useBadgePresets()` (`src/lib/use-badge-presets.ts`); their defaults, limit and validation are in `src/lib/badge-presets.ts`, and screens never hard-code badge values. A new tab path must be added in three places: `src/lib/tab-access.ts`, the `user_tab_permissions_tab_path_check` constraint and `replace_user_tab_permissions`. Why: the lists are edited in Settings, and a tab missing from the database list cannot be saved.
