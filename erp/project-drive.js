// Pure Google Drive helpers shared by the browser UI, Node tests, and supabase/functions/erp-drive.
// Keep free of DOM and network imports so both Deno and Node can import this module directly.

export const MAX_DRIVE_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB per file via edge function
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DEFAULT_ROOT_FOLDER_NAME = 'ERP Survey - เอกสารโครงการ';

export const DRIVE_ID_RE = /^[A-Za-z0-9_-]{10,128}$/;
const RESOURCE_KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const FOLDER_PATH_RE = /^\/drive\/(?:u\/\d+\/|mobile\/)?folders\/([A-Za-z0-9_-]{10,128})\/?$/;
const FILE_PATH_RE = /^\/(?:file\/d\/|open\b)/;

export const DRIVE_ERRORS = {
  bad_request: 'คำขอไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง',
  session_expired: 'หมดเวลาการเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่',
  not_allowed: 'คุณไม่มีสิทธิ์ทำรายการนี้',
  not_found: 'ไม่พบข้อมูลโครงการหรือไฟล์ที่ระบุ',
  no_drive: 'ยังไม่ได้เชื่อม Google Drive กรุณาตั้งค่าตามคู่มือผู้ดูแลระบบ',
  misconfigured: 'ตั้งค่ารหัสเชื่อมต่อ Google Drive ไม่ถูกต้อง กรุณาแจ้งผู้ดูแลระบบ',
  root_inaccessible: 'เข้าถึงโฟลเดอร์หลักใน Google Drive ไม่ได้ (สิทธิ์ drive.file ใช้ได้เฉพาะโฟลเดอร์ที่ระบบสร้างเอง แนะนำให้เว้นว่าง GOOGLE_DRIVE_ROOT_FOLDER_ID)',
  folder_inaccessible: 'โฟลเดอร์นี้เป็นลิงก์ภายนอกที่ไม่ได้สร้างผ่านระบบ กดสร้างโฟลเดอร์โครงการอัตโนมัติก่อนอัปโหลดไฟล์',
  empty_file: 'ไม่สามารถอัปโหลดไฟล์ว่างเปล่าได้',
  too_large: 'ไฟล์มีขนาดเกิน 20 MB กรุณากด "เปิดโฟลเดอร์เอกสาร" เพื่ออัปโหลดใน Google Drive โดยตรง',
  bad_filename: 'ชื่อไฟล์ไม่ถูกต้อง',
  rate_limit: 'ทำรายการถี่เกินไป กรุณารอสักครู่แล้วลองใหม่',
  timeout: 'เชื่อมต่อ Google Drive ใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง',
  drive_auth_failed: 'รหัสเชื่อมต่อ Google Drive หมดอายุหรือถูกยกเลิก กรุณาให้ผู้ดูแลระบบตรวจสอบการตั้งค่า',
  drive_quota: 'พื้นที่เก็บข้อมูลของบัญชี Google Drive เต็ม กรุณาตรวจสอบพื้นที่ว่าง',
  drive_error: 'เชื่อมต่อ Google Drive ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
  read_failed: 'อ่านข้อมูลโครงการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
  write_failed: 'บันทึกข้อมูลโฟลเดอร์โครงการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
};

/**
 * Parse and canonicalize a pasted Google Drive folder URL.
 * Accepts:
 *   - empty / null → { ok: true, empty: true, id: null, url: null, error: '' }
 *   - https://drive.google.com/drive/folders/<id>[?usp=sharing|?resourcekey=...]
 *   - https://drive.google.com/drive/u/0/folders/<id>
 *   - https://drive.google.com/drive/mobile/folders/<id>
 * Rejects non-https URLs, non-drive.google.com hosts, single-file links (/file/d/...), and malformed IDs.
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

/** Validator for erp/core.js openForm(): '' when valid/blank, Thai message when invalid. */
export function validateDriveFolderUrl(raw) {
  const res = parseDriveFolderUrl(raw);
  return res.ok ? '' : res.error;
}

/** Extract a raw Drive folder ID from either an ID string or a valid Drive folder URL; null if invalid. */
export function extractDriveFolderId(value) {
  const s = String(value ?? '').trim();
  if (!s) return null;
  if (DRIVE_ID_RE.test(s)) return s;
  const parsed = parseDriveFolderUrl(s);
  return parsed.ok && !parsed.empty ? parsed.id : null;
}

/** Canonical folder name in Google Drive: "<project code> — <project name>". */
export function buildProjectFolderName(project) {
  const clean = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f/\\]+/g, ' ').replace(/\s+/g, ' ').trim();
  const code = clean(project?.code);
  const name = clean(project?.name);
  const combined = [code, name].filter(Boolean).join(' — ') || 'โครงการ ERP';
  return combined.slice(0, 180);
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

export function driveErrorMessage(code) {
  return DRIVE_ERRORS[code] || DRIVE_ERRORS.drive_error;
}
