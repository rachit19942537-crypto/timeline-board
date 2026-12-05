// Pure Google Drive & document-type helpers shared by the browser UI, Node tests, and supabase/functions/erp-drive.
// Keep free of DOM and network imports so both Deno and Node can import this module directly.

export const MAX_DRIVE_UPLOAD_BYTES = 20 * 1024 * 1024;   // 20 MB per uploaded file
export const MAX_DRIVE_DOWNLOAD_BYTES = 50 * 1024 * 1024; // 50 MB max streamed download via edge function
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DEFAULT_ROOT_FOLDER_NAME = 'ERP Survey - เอกสารโครงการ';

export const ALLOWED_OWNER_TYPES = ['project', 'quotation', 'po', 'bid', 'guarantee'];

/** Default project document types (matches 0016_project_docs.sql seed; also used as graceful fallback before 0016 is applied). */
export const DEFAULT_PROJECT_DOC_TYPES = [
  {
    id: 'default-tor',
    scope: 'project',
    code: 'tor',
    name: 'เอกสาร TOR',
    hint: 'ร่างหรือประกาศขอบเขตงาน (TOR) คุณลักษณะเฉพาะ และตารางเปรียบเทียบสเปก',
    sort_order: 10,
    active: true,
  },
  {
    id: 'default-catalogue',
    scope: 'project',
    code: 'catalogue',
    name: 'แค็ตตาล็อก (Catalogue)',
    hint: 'แค็ตตาล็อกสินค้า แผ่นพับข้อมูลทางเทคนิค (Datasheet) และคู่มืออุปกรณ์',
    sort_order: 20,
    active: true,
  },
  {
    id: 'default-auth-letter',
    scope: 'project',
    code: 'auth_letter',
    name: 'หนังสือแต่งตั้งตัวแทน',
    hint: 'หนังสือรับรองหรือแต่งตั้งตัวแทนจำหน่ายจากผู้ผลิตหรือผู้นำเข้า',
    sort_order: 30,
    active: true,
  },
  {
    id: 'default-contract',
    scope: 'project',
    code: 'contract',
    name: 'สัญญาและเอกสารแนบ',
    hint: 'สัญญาจ้าง ใบสั่งจ้าง หนังสือสนองรับราคา และหลักประกันสัญญา',
    sort_order: 40,
    active: true,
  },
  {
    id: 'default-delivery',
    scope: 'project',
    code: 'delivery',
    name: 'ใบส่งมอบ-ตรวจรับ',
    hint: 'หนังสือส่งมอบงาน ใบตรวจรับพัสดุ ภาพถ่ายการติดตั้ง และผลทดสอบหน้างาน',
    sort_order: 50,
    active: true,
  },
  {
    id: 'default-other',
    scope: 'project',
    code: 'other',
    name: 'อื่น ๆ',
    hint: 'เอกสารประกอบอื่น ๆ เช่น หนังสือขอขยายเวลา แบบแก้ไข หรือบันทึกข้อความ',
    sort_order: 60,
    active: true,
  },
];

export const DRIVE_ID_RE = /^[A-Za-z0-9_-]{10,128}$/;
const RESOURCE_KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const FOLDER_PATH_RE = /^\/drive\/(?:u\/\d+\/|mobile\/)?folders\/([A-Za-z0-9_-]{10,128})\/?$/;
const FILE_PATH_RE = /^\/(?:file\/d\/|open\b)/;

export const DRIVE_ERRORS = {
  bad_request: 'คำขอไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง',
  session_expired: 'หมดเวลาการเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่',
  not_allowed: 'คุณไม่มีสิทธิ์ทำรายการนี้',
  not_found: 'ไม่พบข้อมูลโครงการหรือไฟล์ที่ระบุ',
  type_inactive: 'หมวดเอกสารนี้ถูกซ่อนไว้ กรุณาเลือกหมวดที่เปิดใช้งานอยู่',
  no_drive: 'ยังไม่ได้เชื่อม Google Drive กรุณาตั้งค่าตามคู่มือผู้ดูแลระบบ',
  misconfigured: 'ตั้งค่ารหัสเชื่อมต่อ Google Drive ไม่ถูกต้อง กรุณาแจ้งผู้ดูแลระบบ',
  root_inaccessible: 'เข้าถึงโฟลเดอร์หลักใน Google Drive ไม่ได้ (สิทธิ์ drive.file ใช้ได้เฉพาะโฟลเดอร์ที่ระบบสร้างเอง แนะนำให้เว้นว่าง GOOGLE_DRIVE_ROOT_FOLDER_ID)',
  folder_inaccessible: 'โฟลเดอร์ปัจจุบันเป็นลิงก์ภายนอกที่วางเอง กรุณากดสร้างโฟลเดอร์โครงการในระบบก่อนแนบไฟล์',
  empty_file: 'ไม่สามารถอัปโหลดไฟล์ว่างเปล่าได้',
  too_large: 'ไฟล์มีขนาดเกิน 20 MB กรุณากด "เปิดโฟลเดอร์เอกสาร" เพื่ออัปโหลดใน Google Drive โดยตรง',
  download_too_large: 'ไฟล์มีขนาดเกิน 50 MB สำหรับดาวน์โหลดผ่านระบบ กรุณากด "เปิดใน Drive" แทน',
  bad_filename: 'ชื่อไฟล์ไม่ถูกต้อง',
  rate_limit: 'ทำรายการถี่เกินไป กรุณารอสักครู่แล้วลองใหม่',
  timeout: 'เชื่อมต่อ Google Drive ใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง',
  drive_auth_failed: 'รหัสเชื่อมต่อ Google Drive หมดอายุหรือถูกยกเลิก กรุณาให้ผู้ดูแลระบบตรวจสอบการตั้งค่า',
  drive_quota: 'พื้นที่เก็บข้อมูลของบัญชี Google Drive เต็ม กรุณาตรวจสอบพื้นที่ว่าง',
  drive_error: 'เชื่อมต่อ Google Drive ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
  read_failed: 'อ่านข้อมูลเอกสารไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
  write_failed: 'บันทึกข้อมูลเอกสารไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
};

/**
 * Parse and canonicalize a pasted Google Drive folder URL.
 */
export function parseDriveFolderUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: true, empty: true, id: null, url: null, error: '' };
  if (s.length > 500) {
    return { ok: false, empty: false, id: null, url: null, error: 'ลิงก์ยาวเกินไป (ไม่เกิน 500 ตัวอักษร)' };
  }
  let u;
  try {
    u = new URL(s);
  } catch {
    return {
      ok: false,
      empty: false,
      id: null,
      url: null,
      error: 'กรุณาวางลิงก์โฟลเดอร์จาก Google Drive เช่น https://drive.google.com/drive/folders/...',
    };
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || u.port || u.username || u.password) {
    return {
      ok: false,
      empty: false,
      id: null,
      url: null,
      error: 'ลิงก์ต้องขึ้นต้นด้วย https://drive.google.com/drive/folders/...',
    };
  }
  if (host === 'docs.google.com' || (host === 'drive.google.com' && FILE_PATH_RE.test(u.pathname))) {
    return {
      ok: false,
      empty: false,
      id: null,
      url: null,
      error: 'ลิงก์นี้เป็นลิงก์ไฟล์เดี่ยว กรุณาวางลิงก์โฟลเดอร์จาก Google Drive (ที่มี /drive/folders/...)',
    };
  }
  if (host !== 'drive.google.com') {
    return {
      ok: false,
      empty: false,
      id: null,
      url: null,
      error: 'ต้องเป็นลิงก์จาก drive.google.com เท่านั้น',
    };
  }
  const m = FOLDER_PATH_RE.exec(u.pathname);
  if (!m) {
    return {
      ok: false,
      empty: false,
      id: null,
      url: null,
      error: 'รูปแบบลิงก์โฟลเดอร์ไม่ถูกต้อง ต้องเป็น https://drive.google.com/drive/folders/<รหัสโฟลเดอร์>',
    };
  }
  const id = m[1];
  const rk = u.searchParams.get('resourcekey');
  if (rk != null && rk !== '' && !RESOURCE_KEY_RE.test(rk)) {
    return {
      ok: false,
      empty: false,
      id: null,
      url: null,
      error: 'พารามิเตอร์ resourcekey ในลิงก์ไม่ถูกต้อง',
    };
  }
  const url = `https://drive.google.com/drive/folders/${id}${rk ? `?resourcekey=${rk}` : ''}`;
  return { ok: true, empty: false, id, url, error: '' };
}

export function validateDriveFolderUrl(raw) {
  const res = parseDriveFolderUrl(raw);
  return res.ok ? '' : res.error;
}

export function extractDriveFolderId(value) {
  const s = String(value ?? '').trim();
  if (!s) return null;
  if (DRIVE_ID_RE.test(s)) return s;
  const parsed = parseDriveFolderUrl(s);
  return parsed.ok && !parsed.empty ? parsed.id : null;
}

/** Canonical project folder name in Google Drive: "<project code> — <project name>". */
export function buildProjectFolderName(project) {
  const clean = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f/\\]+/g, ' ').replace(/\s+/g, ' ').trim();
  const code = clean(project?.code);
  const name = clean(project?.name);
  const combined = [code, name].filter(Boolean).join(' — ') || 'โครงการ ERP';
  return combined.slice(0, 180);
}

/** Canonical document-type subfolder name under a project folder: "<type name>". */
export function buildTypeFolderName(typeName) {
  const cleaned = String(typeName ?? '')
    .replace(/[/\\]+/g, '-')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || 'เอกสารทั่วไป').slice(0, 100);
}

/** Clean an uploaded file name while preserving Thai characters and extension. */
export function sanitizeUploadFileName(raw) {
  const base = String(raw ?? '')
    .split(/[/\\]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f]+/g, '')
    .trim()
    .replace(/^\.+/, '');
  if (!base) return '';
  return base.length <= 200 ? base : base.slice(0, 200);
}

/**
 * Build a safe RFC 6266 / RFC 5987 Content-Disposition attachment header that preserves Thai UTF-8 filenames.
 */
export function buildContentDisposition(rawName) {
  const safeName = sanitizeUploadFileName(rawName) || 'document';
  const asciiFallback = safeName
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\;]/g, '_')
    .trim() || 'document';
  const encodedUtf8 = encodeURIComponent(safeName).replace(
    /['()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

/** Safe https://drive.google.com/ URL for opening a file or folder in a new browser tab. */
export function safeDriveWebUrl(id, webViewLink, isFolder = false) {
  if (typeof webViewLink === 'string') {
    try {
      const u = new URL(webViewLink);
      if (u.protocol === 'https:' && (u.hostname === 'drive.google.com' || u.hostname === 'docs.google.com')) {
        return u.toString();
      }
    } catch { /* fall back to canonical */ }
  }
  if (DRIVE_ID_RE.test(String(id ?? ''))) {
    return isFolder
      ? `https://drive.google.com/drive/folders/${id}`
      : `https://drive.google.com/file/d/${id}/view`;
  }
  return null;
}

/** Human-readable file size (e.g. '245 KB', '3.4 MB'). */
export function formatDriveBytes(bytes) {
  if (bytes == null || bytes === '') return '—';
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) {
    const kb = n / 1024;
    return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1).replace(/\.0$/, '')} KB`;
  }
  const mb = n / (1024 * 1024);
  if (mb < 1024) return `${mb >= 100 ? Math.round(mb) : mb.toFixed(2).replace(/\.?0+$/, '')} MB`;
  return `${(mb / 1024).toFixed(2).replace(/\.?0+$/, '')} GB`;
}

/**
 * Group non-deleted files by document type and compute checklist + visibility:
 *   - Active types are always visible in sort_order, and appear in the top checklist.
 *   - Hidden types (active === false) stay hidden when empty, but remain visible if they already hold files!
 */
export function summarizeDocTypes(types = [], files = []) {
  const orderedTypes = [...types].sort((a, b) => {
    const d = (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
    if (d !== 0) return d;
    return String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.name || '').localeCompare(String(b.name || ''), 'th');
  });

  const liveFiles = (files || []).filter((f) => f && !f.deleted_at);
  const byType = new Map();
  for (const f of liveFiles) {
    const list = byType.get(f.type_id) || [];
    list.push(f);
    byType.set(f.type_id, list);
  }

  const activeTypes = orderedTypes.filter((t) => t.active !== false);
  const visibleTypes = orderedTypes
    .filter((t) => t.active !== false || (byType.get(t.id)?.length || 0) > 0)
    .map((t) => ({
      ...t,
      files: byType.get(t.id) || [],
    }));

  const checklist = activeTypes.map((t) => {
    const count = byType.get(t.id)?.length || 0;
    return {
      id: t.id,
      name: t.name,
      count,
      hasFiles: count > 0,
    };
  });

  const filledTypeCount = checklist.filter((c) => c.hasFiles).length;
  return {
    visibleTypes,
    checklist,
    filledTypeCount,
    totalActiveTypes: activeTypes.length,
    totalFileCount: liveFiles.length,
  };
}

export function driveErrorMessage(code) {
  return DRIVE_ERRORS[code] || DRIVE_ERRORS.drive_error;
}
