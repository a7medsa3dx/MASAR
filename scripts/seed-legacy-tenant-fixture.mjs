/** Build representative, synthetic legacy tables and UPDATE hooks for local PG tests. */
export async function seedLegacyTenantFixture(db,tables,worker){
  if(tables.length!==52||new Set(tables).size!==52||tables.some(name=>!/^[a-z_]+$/.test(name)))
    throw Error("Expected the exact safe inventory of 52 fixture tables");
  await db.query(`create table public.profiles(id uuid primary key,role text not null,active boolean not null,
      employee_code text,full_name text,job_title text,created_at timestamptz not null default now());
    create table public.company_settings(id boolean primary key,company_name text,address text,latitude double precision,
      longitude double precision,allowed_radius_m integer,grace_minutes integer,break_minutes integer,timezone text,work_start time,work_end time,
      manager_logo_url text,employee_logo_url text,updated_at timestamptz default now());
    create table public.attendance_deduction_settings(id boolean primary key,late_check_in_enabled boolean,late_check_in_amount numeric,
      early_check_out_enabled boolean,early_check_out_amount numeric,updated_at timestamptz default now());
    create table public.daily_report_deduction_settings(id boolean primary key,enabled boolean,activation_date date,
      deduction_amount numeric,updated_at timestamptz default now());
    insert into public.company_settings values(true,'Fixture Legacy','Original',null,null,70,15,60,'Africa/Cairo','10:00','19:00',null,null,now());
    insert into public.attendance_deduction_settings values(true,true,17,false,0,now());
    insert into public.daily_report_deduction_settings values(true,false,null,0,now());`);
  await db.query("insert into public.profiles(id,role,active,employee_code,full_name) values($1,'employee',true,'EMP1','Fixture')",[worker]);
  for(const table of tables){
    await db.query(`create table public.${table}(id int primary key,payload text);
      insert into public.${table} values(1,'unchanged');`);
  }
  await db.query("alter table public.attendance add column employee_id uuid references public.profiles(id)");
  await db.query("update public.attendance set employee_id=$1",[worker]);
  const hooked=["attendance","daily_reports","master_customers"];
  await db.query(`create table public.fixture_update_effects (name text not null);
    create function public.fixture_track_update() returns trigger language plpgsql as $$
    begin insert into public.fixture_update_effects values(TG_TABLE_NAME); return new; end $$;`);
  for(const table of hooked)await db.query(`create trigger fixture_track_update after update on public.${table}
    for each row execute function public.fixture_track_update()`);
  // A legacy read grant is part of the logical archive, not recreated by the restore runner.
  await db.query("grant select on public.attendance to authenticated");
}
