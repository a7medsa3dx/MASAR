import {readFile} from "node:fs/promises";
export const id=n=>`12345678-1234-1234-1234-${String(n).padStart(12,"0")}`,at="2026-12-13T10:00:01.123456Z";
const read=n=>readFile(new URL("../../supabase/drafts/20261213_"+n+".sql.draft",import.meta.url),"utf8");
export const apply=async(db,n)=>db.query(await read(n));
export async function setupApprovalFixture(db){
 await db.query(`
 create schema private;
 create role anon; create role authenticated; create role service_role;
 create table companies(id uuid primary key,slug text,status text);
 create table profiles(id uuid primary key,active boolean,account_status text);
 create table company_memberships(company_id uuid,user_id uuid,role text,status text,primary key(company_id,user_id));
 create table company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
 create table application_types(id uuid primary key,name text,active boolean);
 create table private.company_sale_pending_application_allowlist(company_id uuid,application_type_key text,request_label text,
   primary key(company_id,application_type_key));
 create table employee_sale_requests(id uuid primary key,company_id uuid not null,employee_id uuid not null,sale_type text,
   amount numeric not null,sale_date date not null,customer_phone text,whatsapp_username text,updated_at timestamptz not null,
   status text not null,reviewed_by uuid,reviewed_at timestamptz,unique(company_id,id));
 alter table employee_sale_requests enable row level security;
 create table sales_transactions(id uuid primary key,company_id uuid not null,employee_id uuid not null,sale_type text,
   sale_request_id uuid not null unique,sale_date date not null,amount numeric not null,unique(company_id,id),
   foreign key(company_id,sale_request_id) references employee_sale_requests(company_id,id));
 alter table sales_transactions enable row level security;
 create table master_customers(id uuid primary key,company_id uuid not null,phone text,whatsapp_username_normalized text,
   unique(company_id,id),unique(company_id,phone),unique(company_id,whatsapp_username_normalized));
 alter table master_customers enable row level security;
 create table legacy_commission_fixture(company_id uuid primary key,rate numeric);
 insert into companies values('${id(1)}','north','active'),('${id(2)}','south','active'),('${id(3)}','el-lithy-group','active');
 insert into profiles values('${id(4)}',true,'active'),('${id(5)}',true,'active'),('${id(6)}',true,'active'),('${id(7)}',true,'active');
 insert into company_memberships values('${id(1)}','${id(4)}','owner','active'),('${id(2)}','${id(5)}','admin','active'),
 ('${id(3)}','${id(4)}','owner','active'),('${id(1)}','${id(6)}','member','active'),('${id(2)}','${id(7)}','member','active');
 insert into company_enabled_modules values('${id(1)}','sales',true),('${id(2)}','sales',true),('${id(3)}','sales',true);
 insert into application_types values('${id(10)}','North and South app',true);
 insert into private.company_sale_pending_application_allowlist values
 ('${id(1)}','${id(10)}','North and South app'),('${id(2)}','${id(10)}','North and South app');
 insert into master_customers values('${id(20)}','${id(1)}','+15555550199','shared'),('${id(21)}','${id(2)}','+15555550199','shared');
 insert into legacy_commission_fixture values('${id(3)}',0.005);
 `);
 await apply(db,"company_sale_type_identity");
 await apply(db,"pending_sale_request_identities");
 await db.query(`
 alter table employee_sale_requests add unique(company_id,id,application_type_id);
 create table customer_sale_executions(id uuid primary key,company_id uuid not null,
   sale_request_id uuid not null unique,employee_id uuid not null,sales_transaction_id uuid not null unique,
   master_customer_id uuid not null,application_type_id uuid not null,sale_type text,amount numeric not null,sale_date date not null,
   foreign key(company_id,sale_request_id) references employee_sale_requests(company_id,id),
   foreign key(company_id,sale_request_id,application_type_id) references employee_sale_requests(company_id,id,application_type_id),
   foreign key(company_id,sales_transaction_id) references sales_transactions(company_id,id),
   foreign key(company_id,master_customer_id) references master_customers(company_id,id));
 alter table customer_sale_executions enable row level security;
 insert into private.company_sale_types(company_id,id,code,label) values('${id(1)}','${id(11)}','direct','Direct sale');
 insert into employee_sale_requests(id,company_id,employee_id,application_type_id,company_sale_type_id,amount,sale_date,
    updated_at,status,customer_phone,whatsapp_username) values
 ('${id(30)}','${id(1)}','${id(6)}','${id(10)}','${id(11)}',45.25,'2026-12-13','${at}','pending','+15555550199','@shared'),
 ('${id(31)}','${id(2)}','${id(7)}','${id(10)}',null,10,'2026-12-13','${at}','pending','+15555550199','@shared'),
 ('${id(32)}','${id(1)}','${id(6)}','${id(10)}',null,15,'2026-12-13','${at}','pending','+15555550192',null),
 ('${id(33)}','${id(1)}','${id(6)}','${id(10)}',null,80,'2026-12-13','${at}','pending','+15555550199',null);
 `);
 for(const f of ["submit_reviewed_company_pending_sale_request","reviewed_pending_sale_customer_match","reviewed_company_sale_receipt",
   "reviewed_company_sale_downstream_shape","approve_reviewed_existing_customer_sale","reviewed_existing_customer_sale_gateway"]) await apply(db,f);
}
