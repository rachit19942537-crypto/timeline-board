// ERP Survey — login service (name + PIN) on top of Supabase Auth.
// Every answer is HTTP 200 JSON: { ok: true, ... } or { ok: false, error, message }.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { changeNote, cleanStaffText, lastLogin, writeLog } from "./log.js";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SB_URL, SERVICE, noSession);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MSG: Record<string, string> = {
  invalid: "ชื่อหรือ PIN ไม่ถูกต้อง",
  locked: "ใส่ PIN ผิดหลายครั้ง บัญชีถูกล็อกชั่วคราว 15 นาที",
  bad_pin: "PIN ต้องเป็นตัวเลข 4–8 หลัก",
  bad_name: "กรุณาใส่ชื่อ (ไม่เกิน 60 ตัวอักษร)",
  bad_role: "ตำแหน่งสิทธิ์ไม่ถูกต้อง",
  bad_staff: "ชื่อพนักงานและตำแหน่งยาวได้ไม่เกิน 120 ตัวอักษร",
  name_taken: "มีผู้ใช้ชื่อนี้อยู่แล้ว",
  has_admin: "ระบบมีผู้ดูแลแล้ว กรุณาเข้าสู่ระบบ",
  not_allowed: "คุณไม่มีสิทธิ์ทำรายการนี้",
  last_admin: "ต้องมีผู้ดูแลระบบที่ใช้งานได้อย่างน้อย 1 คน",
  no_user: "ไม่พบผู้ใช้นี้",
  bad_request: "คำขอไม่ถูกต้อง",
  server: "ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง",
};

const ROLES = ["admin", "manager", "staff", "viewer"];
const PIN_RE = /^[0-9]{4,8}$/;

function out(body: unknown) {
  return new Response(JSON.stringify(body), { headers: { ...cors, "Content-Type": "application/json" } });
}
function fail(error: string, extra: Record<string, unknown> = {}) {
  return out({ ok: false, error, message: MSG[error] ?? MSG.server, ...extra });
}
function cleanName(v: unknown) {
  return typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
}

type ErpUser = { id: string; name: string; role: string; active: boolean };

async function caller(req: Request): Promise<ErpUser | null> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token || token === ANON) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return null;
  const { data: u } = await admin.from("erp_users").select("id,name,role,active")
    .eq("auth_user_id", data.user.id).maybeSingle();
  return u && u.active ? (u as ErpUser) : null;
}

async function createUser(name: string, pin: string, role: string, setup = false): Promise<{ id?: string; error?: string }> {
  if (!name || name.length > 60) return { error: "bad_name" };
  if (!PIN_RE.test(pin)) return { error: "bad_pin" };
  if (!ROLES.includes(role)) return { error: "bad_role" };
  const pattern = name.replace(/[\\%_]/g, (m) => "\\" + m);
  const { data: same } = await admin.from("erp_users").select("id").ilike("name", pattern).limit(1);
  if (same && same.length) return { error: setup ? "has_admin" : "name_taken" };

  const email = `u-${crypto.randomUUID()}@erp-survey.invalid`;
  const password = crypto.randomUUID() + crypto.randomUUID();
  const { data: au, error: e1 } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (e1 || !au?.user) { console.error("createUser auth", e1?.message); return { error: "server" }; }
  const { data: id, error: e2 } = await admin.rpc("erp_auth_create", {
    p_name: name, p_pin: pin, p_role: role, p_auth_user_id: au.user.id, p_email: email, p_password: password, p_setup: setup,
  });
  if (e2) {
    await admin.auth.admin.deleteUser(au.user.id);
    if (e2.message === "has_admin") return { error: "has_admin" };
    if (e2.code === "23505") return { error: "name_taken" };
    if (/bad_pin/.test(e2.message)) return { error: "bad_pin" };
    if (/bad_name/.test(e2.message)) return { error: "bad_name" };
    console.error("createUser rpc", e2.message);
    return { error: "server" };
  }
  return { id: id as string };
}

// The access log (erp_access_log) gets one row per attempt. `v.log` says why an attempt failed (unknown name,
// closed account, wrong PIN, locked); it is for the log only and is never sent to the browser, which still gets
// the same "ชื่อหรือ PIN ไม่ถูกต้อง" for all of them. The staff name is sent only after the PIN was right.
async function signIn(req: Request, name: string, pin: string, event = "login_ok") {
  const { data: v, error } = await admin.rpc("erp_auth_verify", { p_name: name, p_pin: pin });
  if (error || !v) { console.error("verify", error?.message); return fail("server"); }
  if (!v.ok) {
    await writeLog(admin, {
      event: v.log ?? (v.reason === "locked" ? "login_locked" : "login_bad_pin"),
      userId: v.user_id, loginName: name, detail: v.detail, headers: req.headers,
    });
    return fail(v.reason ?? "invalid", { tries_left: v.tries_left, locked_until: v.locked_until });
  }
  const anon = createClient(SB_URL, ANON, noSession);
  const { data: s, error: e2 } = await anon.auth.signInWithPassword({ email: v.email, password: v.password });
  if (e2 || !s?.session) { console.error("signIn", e2?.message); return fail("server"); }
  const last = await lastLogin(admin, v.user_id);
  await writeLog(admin, { event, userId: v.user_id, loginName: v.name, headers: req.headers });
  return out({
    ok: true,
    session: { access_token: s.session.access_token, refresh_token: s.session.refresh_token },
    user: { id: v.user_id, name: v.name, role: v.role, staff_name: v.staff_name ?? "", position: v.position ?? "" },
    last_login_at: last,
  });
}

async function activeAdminCount(exceptId?: string) {
  let q = admin.from("erp_users").select("id", { count: "exact", head: true }).eq("role", "admin").eq("active", true);
  if (exceptId) q = q.neq("id", exceptId);
  const { count } = await q;
  return count ?? 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("bad_request");
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return fail("bad_request"); }
  const action = String(b.action ?? "");
  const pin = typeof b.pin === "string" ? b.pin : "";

  try {
    if (action === "status") {
      const { data, error } = await admin.rpc("erp_auth_has_admin");
      if (error) { console.error("status", error.message); return fail("server"); }
      return out({ ok: true, has_admin: !!data });
    }

    if (action === "setup") {
      const { data: has, error } = await admin.rpc("erp_auth_has_admin");
      if (error) return fail("server");
      if (has) return fail("has_admin");
      const name = cleanName(b.name);
      const made = await createUser(name, pin, "admin", true);
      if (made.error) return fail(made.error);
      return await signIn(req, name, pin, "setup");
    }

    if (action === "login") {
      const name = cleanName(b.name);
      if (!name || !pin) return fail("invalid");
      return await signIn(req, name, pin);
    }

    // ---- everything below needs a logged-in, active ERP user
    const me = await caller(req);
    if (!me) return fail("not_allowed");

    // The browser says goodbye before it drops its session, so the log shows when somebody left.
    if (action === "logout") {
      await writeLog(admin, { event: "logout", userId: me.id, loginName: me.name, headers: req.headers });
      return out({ ok: true });
    }

    if (action === "change_pin") {
      const oldPin = typeof b.old_pin === "string" ? b.old_pin : "";
      const newPin = typeof b.new_pin === "string" ? b.new_pin : "";
      if (!PIN_RE.test(newPin)) return fail("bad_pin");
      const { data: v, error } = await admin.rpc("erp_auth_verify", { p_name: me.name, p_pin: oldPin });
      if (error || !v) return fail("server");
      if (!v.ok) {
        await writeLog(admin, { event: "pin_change_failed", userId: me.id, loginName: me.name,
          detail: v.reason === "locked" ? "บัญชีถูกล็อก" : "PIN เดิมไม่ถูกต้อง", headers: req.headers });
        return fail(v.reason ?? "invalid", { message: v.reason === "locked" ? MSG.locked : "PIN เดิมไม่ถูกต้อง" });
      }
      const { error: e2 } = await admin.rpc("erp_auth_set_pin", { p_user_id: me.id, p_pin: newPin });
      if (e2) return fail("server");
      await writeLog(admin, { event: "pin_changed", userId: me.id, loginName: me.name, headers: req.headers });
      return out({ ok: true });
    }

    if (me.role !== "admin") return fail("not_allowed");

    if (action === "create_user") {
      const staffName = cleanStaffText(b.staff_name), position = cleanStaffText(b.position);
      if (staffName === null || position === null) return fail("bad_staff");
      const name = cleanName(b.name), role = String(b.role ?? "staff");
      const made = await createUser(name, pin, role);
      if (made.error) return fail(made.error);
      // The account exists from here on. The staff name is a second step (the columns come with migration 0029):
      // when it cannot be stored the administrator is told, and can add it with "แก้ไข".
      let staffSaved = true;
      if (staffName || position) {
        const { error } = await admin.from("erp_users").update({ staff_name: staffName, position }).eq("id", made.id);
        if (error) { console.error("create_user staff", error.message); staffSaved = false; }
      }
      await writeLog(admin, { event: "user_created", userId: made.id, loginName: name, actorId: me.id,
        detail: "สิทธิ์ " + role, headers: req.headers });
      return out({ ok: true, id: made.id, staff_saved: staffSaved });
    }

    if (action === "reset_pin") {
      if (!PIN_RE.test(pin)) return fail("bad_pin");
      const targetId = String(b.user_id ?? "");
      const { error } = await admin.rpc("erp_auth_set_pin", { p_user_id: targetId, p_pin: pin });
      if (error) return fail(/no_user/.test(error.message) ? "no_user" : "server");
      const { data: target } = await admin.from("erp_users").select("name").eq("id", targetId).maybeSingle();
      await writeLog(admin, { event: "pin_reset", userId: targetId, loginName: target?.name ?? "", actorId: me.id, headers: req.headers });
      return out({ ok: true });
    }

    if (action === "update_user") {
      const id = String(b.user_id ?? "");
      const { data: target } = await admin.from("erp_users").select("id,name,role,active").eq("id", id).maybeSingle();
      if (!target) return fail("no_user");
      const patch: Record<string, unknown> = {};
      if (b.name !== undefined) {
        const name = cleanName(b.name);
        if (!name || name.length > 60) return fail("bad_name");
        patch.name = name;
      }
      if (b.role !== undefined) {
        if (!ROLES.includes(String(b.role))) return fail("bad_role");
        patch.role = String(b.role);
      }
      if (b.active !== undefined) patch.active = !!b.active;
      for (const key of ["staff_name", "position"]) {
        if (b[key] === undefined) continue;
        const text = cleanStaffText(b[key]);
        if (text === null) return fail("bad_staff");
        patch[key] = text;
      }
      const losesAdmin = target.role === "admin" && target.active &&
        ((patch.role !== undefined && patch.role !== "admin") || patch.active === false);
      if (losesAdmin && (await activeAdminCount(id)) === 0) return fail("last_admin");
      if (Object.keys(patch).length === 0) return out({ ok: true });
      const { error } = await admin.from("erp_users").update(patch).eq("id", id);
      if (error?.message === "last_admin") return fail("last_admin");
      if (error) return fail(error.code === "23505" ? "name_taken" : "server");
      await writeLog(admin, { event: "user_updated", userId: id, loginName: String(patch.name ?? target.name), actorId: me.id,
        detail: changeNote(patch), headers: req.headers });
      return out({ ok: true });
    }

    return fail("bad_request");
  } catch (e) {
    console.error("erp-auth", e instanceof Error ? e.message : String(e));
    return fail("server");
  }
});
