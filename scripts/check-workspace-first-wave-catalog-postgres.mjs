import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";
import {seedLegacyTenantFixture} from "./seed-legacy-tenant-fixture.mjs";

const check=await readFile(new URL("../supabase/checks/workspace_first_wave_catalog_preflight.sql",import.meta.url),"utf8");
const draft=await readFile(new URL("../supabase/drafts/20261206_operational_company_id_backfill.sql.draft",import.meta.url),"utf8");
const list=draft.match(/v_tables text\[\] := array\[([\s\S]*?)\];/)?.[1]??"";
const tables=[...list.matchAll(/'([a-z_]+)'/g)].map(m=>m[1]);
const db=await createFixtureClient();
await db.connect();
try{
  await seedLegacyTenantFixture(db,tables,"00000000-0000-4000-8000-000000000001");
  await db.query(`alter table public.profiles add column username text,
      alter employee_code set not null, alter full_name set not null;
    alter table public.company_settings alter company_name set not null, alter address set not null,
      alter allowed_radius_m set not null, alter grace_minutes set not null, alter break_minutes set not null,
      alter timezone set not null, alter updated_at set not null;
    alter table public.attendance_deduction_settings alter late_check_in_enabled set not null,
      alter late_check_in_amount set not null, alter early_check_out_enabled set not null,
      alter early_check_out_amount set not null, alter updated_at set not null;
    alter table public.daily_report_deduction_settings alter enabled set not null,
      alter deduction_amount set not null, alter updated_at set not null;
    create trigger fixture_username_normalizer before update of username on public.profiles
     for each row execute function public.fixture_track_update();`);
  const assess=async()=>{
    await db.query("begin read only");
    try{return (await db.query(check)).rows[0];}
    finally{await db.query("rollback");}
  };
  const pristine=await assess();
  assert.equal(pristine.catalog_has_no_unreviewed_blockers,true);
  assert.equal(pristine.data_backup_and_release_review_still_required,true);
  assert.deepEqual(pristine.other_column_profile_hooks,["fixture_username_normalizer"]);
  assert.deepEqual(pristine.profile_status_hooks_to_review,[]);
  await db.query(`create function public.fixture_ddl() returns event_trigger language plpgsql as $$ begin null; end $$;
    create event trigger fixture_extension_only on ddl_command_end when tag in ('CREATE EXTENSION')
      execute function public.fixture_ddl();
    create event trigger fixture_reload_schema on ddl_command_end execute function public.fixture_ddl();
    create trigger fixture_any_profile_change before update on public.profiles for each row
      execute function public.fixture_track_update();
    alter table public.company_settings alter column timezone drop not null;
    alter table public.daily_report_deduction_settings drop constraint daily_report_deduction_settings_pkey;
    create table public.companies(id uuid);
    alter table public.profiles add column account_status text;
    create trigger fixture_status_column before update of account_status on public.profiles for each row
      execute function public.fixture_track_update();`);
  const drift=await assess();
  assert.equal(drift.catalog_has_no_unreviewed_blockers,false);
  assert.deepEqual(drift.required_column_drift,["company_settings.timezone"]);
  assert.deepEqual(drift.missing_single_column_primary_keys,["daily_report_deduction_settings"]);
  assert.deepEqual(drift.preexisting_first_wave_objects,["companies","profiles.account_status"]);
  assert.deepEqual(drift.profile_status_hooks_to_review,["fixture_any_profile_change","fixture_status_column"]);
  assert.deepEqual(drift.ddl_hooks_to_review,["fixture_reload_schema"]);
  assert.deepEqual((await db.query("select * from public.fixture_update_effects")).rows,[]);
  console.log("First-wave catalog preflight: exact legacy shape and keys, harmless column-scoped hook distinguished, DDL and profile-status hook review required, no business rows changed.");
}finally{await db.end();}
