begin;
select set_config('request.jwt.claim.sub',(select auth_user_id::text from public.erp_users where name='dev-admin'),true);
set local role authenticated;
do $$ declare a uuid; b uuid; t uuid; u uuid; cats uuid[]; begin
insert into public.categories(name) values('QA37 source') returning id into a;
insert into public.categories(name) values('QA37 target') returning id into b;
insert into public.tasks(title,category_id,start_date,end_date) values('QA37 first',a,current_date,current_date+1) returning id into t;
insert into public.tasks(title,category_id,start_date,end_date) values('QA37 second',a,current_date,current_date+1) returning id into u;
select array_agg(id order by case when id=b then 0 when id=a then 1 else 2 end,sort_order,id)
 into cats from public.categories;
perform public.erp_timeline_reorder('categories',cats,null,null,null);
if (select sort_order from public.categories where id=b)<>(select sort_order-1 from public.categories where id=a)
 then raise exception 'category order'; end if;
perform public.erp_timeline_reorder('tasks',array[u,t],a,t,a);
if (select position from public.erp_timeline_order where task_id=u)<>1 then raise exception 'order'; end if;
perform public.erp_timeline_reorder('tasks',array[t],b,t,a);
if (select category_id from public.tasks where id=t)<>b then raise exception 'move'; end if;
perform public.erp_timeline_reorder('reset',null,b,null,null);
if exists(select 1 from public.erp_timeline_order where task_id=t) then raise exception 'reset'; end if;
delete from public.tasks where id=u;
if exists(select 1 from public.erp_timeline_order where task_id=u) then raise exception 'cascade'; end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub',(select auth_user_id::text from public.erp_users where name='dev-viewer'),true);
set local role authenticated;
do $$ begin
 perform public.erp_timeline_reorder('reset',null,null,null,null);
 raise exception 'viewer accepted';
exception when insufficient_privilege then null; end $$;
rollback;
