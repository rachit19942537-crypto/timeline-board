begin;

alter table public.erp_sales_history
  add column if not exists product_group_override text,
  add column if not exists work_kind_override text;
grant insert(product_group_override,work_kind_override), update(product_group_override,work_kind_override)
  on public.erp_sales_history to authenticated;

-- Seed only on creation, so reapplying preserves administrators' edits and deletions.
do $$
begin
  if to_regclass('public.erp_sales_product_rules') is null then
    create table public.erp_sales_product_rules (
      id uuid primary key default gen_random_uuid(),
      dimension text not null check (dimension in ('group','workKind')),
      label text not null check (btrim(label) <> ''),
      keywords text[] not null check (cardinality(keywords) > 0),
      priority int not null,
      updated_at timestamptz not null default now()
    );
    insert into public.erp_sales_product_rules (dimension,priority,label,keywords) values
      ('group',10,'เครื่องวัดลมและศักยภาพพลังงานลม',array['ลม','กังหัน','ศักยภาพพลังงาน','anemometer','wind']),
      ('group',20,'คุณภาพน้ำ',array['คุณภาพน้ำ','water quality']),
      ('group',30,'น้ำบาดาล',array['บาดาล','บ่อ','หลุมเจาะ','สูบ','dipper','groundwater','borehole']),
      ('group',40,'ระดับน้ำและอุทกวิทยา',array['ระดับน้ำ','กระแสน้ำ','โทรมาตร','น้ำท่า','water level','hydrology','streamflow','telemetry']),
      ('group',50,'ธรณีฟิสิกส์',array['ธรณีฟิสิกส์','ความต้านทานไฟฟ้า','หยั่งลึก','คลื่น','gravity','geophysics','resistivity','seismic']),
      ('group',60,'เจาะสำรวจดิน',array['เจาะ','ตัวอย่างดิน','soil','drilling']),
      ('group',70,'สำรวจทางทะเล',array['ทะเล','echo','sonar','rov','marine']),
      ('group',80,'สำรวจและพิกัดดาวเทียม',array['ดาวเทียม','พิกัด','gnss','gps','กล้อง','total station','satellite']),
      ('group',90,'ยานพาหนะ',array['ยานพาหนะ','รถ','vehicle','truck']),
      ('group',100,'อื่น ๆ / ไม่ระบุ',array['อื่น ๆ','ไม่ระบุ','unspecified']),
      ('workKind',10,'บำรุงรักษา',array['บำรุงรักษา','maintenance']),
      ('workKind',20,'ซ่อม',array['ซ่อม','ซ่อมแซม','repair']),
      ('workKind',30,'ปรับปรุง/ติดตั้ง',array['ปรับปรุง','ติดตั้ง','upgrade','installation']),
      ('workKind',40,'อะไหล่และวัสดุ',array['อะไหล่','วัสดุ','แบตเตอรี่','spare part','battery']),
      ('workKind',50,'ขายสินค้า',array['ซื้อ','จัดซื้อ','ครุภัณฑ์','purchase','supply']),
      ('workKind',60,'จ้างเหมา/บริการ',array['จ้างเหมา','บริการ','service']);
  end if;
end $$;

create table if not exists public.erp_sales_brand_aliases (
  id uuid primary key default gen_random_uuid(),
  alias text not null check (btrim(alias) <> ''),
  canonical text not null check (btrim(canonical) <> ''),
  updated_at timestamptz not null default now()
);
create unique index if not exists erp_sales_brand_alias_unique
  on public.erp_sales_brand_aliases (lower(btrim(alias)));

do $$
declare t text;
begin
  foreach t in array array['erp_sales_product_rules','erp_sales_brand_aliases'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select,insert,update,delete on public.%I to authenticated,service_role',t);
    execute format('drop policy if exists product_read on public.%I',t);
    execute format('create policy product_read on public.%I for select to authenticated using ((select public.erp_sales_history_access()))',t);
    execute format('drop policy if exists product_admin on public.%I',t);
    execute format('create policy product_admin on public.%I for all to authenticated using ((select public.erp_my_role()) = ''admin'') with check ((select public.erp_my_role()) = ''admin'')',t);
    execute format('drop trigger if exists product_updated on public.%I',t);
    execute format('create trigger product_updated before update on public.%I for each row execute function public.set_updated_at()',t);
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
