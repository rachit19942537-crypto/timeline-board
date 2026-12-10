import { activeMenu, flashStatus } from '../status-menu.js';
// Project Google Drive link, per-type document blocks, streaming download, and admin doc-types settings.
// Level A: immediate folder URL field + "เปิดโฟลเดอร์เอกสาร" button (works without Google secrets).
// Level B: data-driven document types, one-glance checklist, per-type multi-file upload, authorized streaming download, and admin/manager trash.

import {
  sb,
  can,
  h,
  icon,
  toast,
  confirmBox,
  pageHeader,
  dataTable,
  openForm,
  lookup,
  fmt,
  statusBadge,
  dbError,
} from '../core.js';
import {
  MAX_DRIVE_UPLOAD_BYTES,
  DEFAULT_PROJECT_DOC_TYPES,
  parseDriveFolderUrl,
  validateDriveFolderUrl,
  sanitizeUploadFileName,
  safeDriveWebUrl,
  formatDriveBytes,
  summarizeDocTypes,
  driveErrorMessage,
} from '../project-drive.js';

export function ensureDriveStyles() {
  if (document.getElementById('erp-project-drive-css')) return;
  document.head.appendChild(
    h('link', { id: 'erp-project-drive-css', rel: 'stylesheet', href: 'erp/modules/project-drive.css' }),
  );
}

/** Field descriptor for openProjectForm() in erp/modules/projects.js. */
export const DRIVE_LINK_FIELD = {
  key: 'drive_folder_url',
  label: 'โฟลเดอร์เอกสาร (Google Drive)',
  type: 'text',
  full: true,
  placeholder: 'https://drive.google.com/drive/folders/...',
  help: 'วางลิงก์โฟลเดอร์จาก Google Drive เพื่อให้ทีมกดเปิดเอกสารของโครงการได้ทันที (เว้นว่างได้)',
  validate: validateDriveFolderUrl,
};

export function driveFolderPatch(rawUrl, existingProject = null) {
  const parsed = parseDriveFolderUrl(rawUrl);
  if (!parsed.ok) throw new Error(parsed.error);
  const nextUrl = parsed.empty ? null : parsed.url;
  const hasColumn = Boolean(existingProject && Object.hasOwn(existingProject, 'drive_folder_url'));
  if (!nextUrl && !hasColumn) return {};
  const keepManagedId =
    nextUrl && existingProject && nextUrl === existingProject.drive_folder_url
      ? existingProject.drive_folder_id || null
      : null;
  return {
    drive_folder_url: nextUrl,
    drive_folder_id: keepManagedId,
  };
}

export function driveOpenButton(rawUrl, { small = true, primary = false, stopRow = false } = {}) {
  const parsed = parseDriveFolderUrl(rawUrl);
  if (!parsed.ok || parsed.empty || !parsed.url) return null;
  const cls = ['btn', small ? 'small' : '', primary ? 'primary' : 'subtle', 'pjd-open-btn']
    .filter(Boolean)
    .join(' ');
  return h(
    'a',
    {
      class: cls,
      href: parsed.url,
      target: '_blank',
      rel: 'noopener noreferrer',
      title: 'เปิดโฟลเดอร์เอกสารใน Google Drive (แท็บใหม่)',
      onclick: stopRow ? (e) => e.stopPropagation() : null,
    },
    icon('folder', 'sm'),
    'เปิดโฟลเดอร์เอกสาร',
  );
}

function isMissingSchemaObject(err, pattern) {
  const msg = `${err?.message || ''} ${err?.details || ''}`;
  return (
    err?.code === '42P01' ||
    err?.code === '42703' ||
    err?.code === 'PGRST204' ||
    err?.code === 'PGRST205' ||
    (/not find|does not exist|schema cache/i.test(msg) && pattern.test(msg))
  );
}

async function extractInvokeError(error, isReadProbe = false) {
  const status = error?.context?.status;
  let code = null;
  try {
    const errJson = await error.context.clone().json();
    code = typeof errJson?.code === 'string' ? errJson.code : null;
  } catch {
    /* non-JSON gateway response */
  }

  if (isReadProbe && status === 404 && (!code || code === 'NOT_FOUND')) {
    return { undeployed: true };
  }
  if (code) return { message: driveErrorMessage(code), code };
  if (status === 401) return { message: driveErrorMessage('session_expired'), code: 'session_expired' };
  if (status === 403) return { message: driveErrorMessage('not_allowed'), code: 'not_allowed' };
  if (status === 413) return { message: driveErrorMessage('too_large'), code: 'too_large' };
  return { message: driveErrorMessage('drive_error'), code: 'drive_error' };
}

async function invokeDrive(body, { signal } = {}) {
  const isReadProbe = !(body instanceof FormData) && (body?.action === 'status' || body?.action === 'list');
  const { data, error } = await sb.functions.invoke('erp-drive', { body, signal });
  if (error) {
    const parsed = await extractInvokeError(error, isReadProbe);
    if (parsed.undeployed) return { ok: true, connected: false };
    const err = new Error(parsed.message);
    err.code = parsed.code;
    throw err;
  }
  if (data instanceof Blob) return data;
  if (!data || typeof data !== 'object') {
    throw new Error(driveErrorMessage('drive_error'));
  }
  if (data.ok === false) {
    const err = new Error(driveErrorMessage(data.code));
    err.code = data.code;
    throw err;
  }
  return data;
}

function saveBlobToDisk(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: fileName, style: 'display:none' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/* ============================================================ Admin Document Types Settings */
function renderDocTypesManager(host) {
  const scope = 'project';
  ensureDriveStyles();
  let rows = [];
  let busy = false;

  const wrap = h('div', { class: 'stack pjd-settings' });
  pageHeader(wrap, {
    title: 'หมวดเอกสาร',
    subtitle: 'จัดลำดับและตั้งชื่อหมวดที่ใช้แนบไฟล์ในโครงการ',
    actions: [{ label: 'เพิ่มหมวดเอกสาร', icon: 'plus', primary: true, onClick: () => openTypeDialog(null) }],
  });

  const infoBox = h('div');
  const tableHost = h('div');
  wrap.append(infoBox, tableHost);
  host.replaceChildren(wrap);

  const STATUS_MAP = {
    on: ['แสดงใช้งาน', 'green'],
    off: ['ซ่อนไว้', 'gray'],
  };

  const columns = [
    {
      key: 'sort_order',
      label: 'ลำดับ',
      width: '96px',
      format: (_v, row) => {
        const idx = rows.findIndex((r) => r.id === row.id);
        if (!can('admin')) return h('span', { class: 'num' }, String(idx + 1));
        return h(
          'div',
          { class: 'pjd-order-cell' },
          h('span', { class: 'num', style: 'min-width:20px' }, String(idx + 1)),
          h(
            'button',
            {
              class: 'icon-btn',
              type: 'button',
              title: 'เลื่อนขึ้น',
              disabled: busy || idx <= 0,
              onclick: () => swapOrder(idx, -1),
            },
            icon('sort-up'),
          ),
          h(
            'button',
            {
              class: 'icon-btn',
              type: 'button',
              title: 'เลื่อนลง',
              disabled: busy || idx === rows.length - 1,
              onclick: () => swapOrder(idx, 1),
            },
            icon('sort-down'),
          ),
        );
      },
    },
    {
      key: 'name',
      label: 'ชื่อหมวดเอกสาร',
      format: (v, row) =>
        h(
          'div',
          null,
          h('b', null, v),
          row.hint ? h('div', { class: 'muted', style: 'font-size:var(--fs-xs)' }, row.hint) : null,
        ),
    },
    {
      key: 'active',
      label: 'สถานะ',
      width: '130px',
      format: (v,row) => h('span', { 'data-status-row': row.id }, statusBadge(v !== false ? 'on' : 'off', STATUS_MAP)),
    },
  ];

  if (can('admin')) {
    columns.push({
      key: '_actions',
      label: '',
      align: 'right',
      sortable: false,
      format: (_v, row) =>
        h(
          'div',
          { class: 'pj-row-actions' },
          h(
            'button',
            { class: 'btn small', type: 'button', disabled: busy, onclick: () => openTypeDialog(row) },
            'แก้ไข',
          ),
          row.updated_at ? activeMenu(row, [STATUS_MAP.on[0], STATUS_MAP.off[0]], () => toggleActive(row)) : null,
        ),
    });
  }

  const dt = dataTable(tableHost, {
    columns,
    rows: null,
    pageSize: 50,
    empty: 'ยังไม่มีหมวดเอกสาร',
  });

  async function load() {
    const { data, error } = await sb
      .from('erp_doc_types')
      .select('*')
      .eq('scope', scope)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id');
    if (error) {
      if (isMissingSchemaObject(error, /erp_doc_types/i)) {
        rows = DEFAULT_PROJECT_DOC_TYPES.map((t) => ({ ...t }));
        infoBox.replaceChildren(
          h(
            'div',
            { class: 'alert info' },
            icon('info'),
            h(
              'span',
              null,
              'แสดงตัวอย่างหมวดเริ่มต้น เมื่อเปิดใช้งานทะเบียนไฟล์แล้วจึงจะเพิ่มและแก้ไขหมวดได้',
            ),
          ),
        );
        dt.update(rows);
        return;
      }
      rows = [];
      dt.update([]);
      toast(dbError(error), 'err');
      return;
    }
    infoBox.replaceChildren();
    rows = data || [];
    dt.update(rows);
  }

  async function openTypeDialog(existing) {
    const isEdit = Boolean(existing);
    const nextSort = rows.length ? Math.max(...rows.map((r) => Number(r.sort_order) || 0)) + 10 : 10;
    const saved = await openForm({
      title: isEdit ? `แก้ไขหมวดเอกสาร: ${existing.name}` : 'เพิ่มหมวดเอกสารใหม่',
      submitText: isEdit ? 'บันทึกการแก้ไข' : 'เพิ่มหมวดเอกสาร',
      fields: [
        {
          key: 'name',
          label: 'ชื่อหมวดเอกสาร',
          type: 'text',
          required: true,
          full: true,
          maxlength: 100,
          placeholder: 'เช่น แบบก่อสร้าง (Shop Drawing), ใบรับประกันสินค้า',
          help: 'ชื่อนี้จะใช้เป็นชื่อโฟลเดอร์ย่อยภายใต้โฟลเดอร์โครงการใน Google Drive ด้วย',
        },
        {
          key: 'hint',
          label: 'คำอธิบายสั้น ๆ',
          type: 'text',
          full: true,
          maxlength: 300,
          placeholder: 'เช่น เอกสารแบบติดตั้งที่อนุมัติแล้วสำหรับหน้างาน',
        },
        ...(isEdit
          ? [
              {
                key: 'active',
                label: 'แสดงหมวดเอกสารนี้ให้เลือกแนบไฟล์ในโครงการ',
                type: 'checkbox',
                full: true,
                help: 'หากเอาเครื่องหมายถูกออก หมวดนี้จะถูกซ่อนจากโครงการที่ยังไม่มีไฟล์ในหมวดนี้ แต่ไฟล์ที่เคยแนบไว้แล้วจะยังแสดงและดาวน์โหลดได้ครบ',
              },
            ]
          : []),
      ],
      values: {
        name: existing?.name || '',
        hint: existing?.hint || '',
        active: existing ? existing.active !== false : true,
      },
      onSubmit: async (vals) => {
        const name = String(vals.name || '')
          .trim()
          .replace(/\s+/g, ' ');
        const hint = String(vals.hint || '').trim();
        if (!name) throw new Error('กรุณาระบุชื่อหมวดเอกสาร');
        if (isEdit) {
          const { data, error } = await sb
            .from('erp_doc_types')
            .update({ name, hint, active: Boolean(vals.active) })
            .eq('id', existing.id)
            .eq('updated_at', existing.updated_at)
            .select('id')
            .maybeSingle();
          if (error) throw error;
          if (!data) throw new Error('บันทึกไม่ได้ ข้อมูลหรือสิทธิ์อาจเปลี่ยนไป กรุณาเปิดรายการล่าสุด');
        } else {
          const { data, error } = await sb
            .from('erp_doc_types')
            .insert({ scope, name, hint, sort_order: nextSort, active: true })
            .select('id')
            .maybeSingle();
          if (error) throw error;
          if (!data) throw new Error('เพิ่มหมวดไม่สำเร็จ: คุณอาจไม่มีสิทธิ์ผู้ดูแลระบบ');
        }
      },
    });
    if (saved) {
      toast(isEdit ? 'บันทึกหมวดเอกสารแล้ว' : 'เพิ่มหมวดเอกสารแล้ว', 'ok');
      await load();
    }
  }

  async function toggleActive(row) {
    if (busy) return;
    const nextActive = row.active === false;
    busy = true;
    const { data, error } = await sb
      .from('erp_doc_types')
      .update({ active: nextActive })
      .eq('id', row.id)
      .eq('updated_at', row.updated_at)
      .select('id')
      .maybeSingle();
    busy = false;
    if (error) {
      toast(dbError(error), 'err');
      return;
    }
    if (!data) {
      toast('เปลี่ยนสถานะไม่ได้ กรุณาตรวจรายการล่าสุดอีกครั้ง', 'err');
      await load();
      return;
    }
    toast(
      nextActive ? `แสดงหมวด "${row.name}" แล้ว` : `ซ่อนหมวด "${row.name}" แล้ว (ไฟล์เดิมยังอยู่ครบ)`,
      'ok',
    );
    await load();
    flashStatus(row.id);
  }

  async function swapOrder(index, delta) {
    const otherIdx = index + delta;
    if (busy || otherIdx < 0 || otherIdx >= rows.length) return;
    busy = true;
    const before = rows.map((row) => row.id);
    const after = [...before];
    [after[index], after[otherIdx]] = [after[otherIdx], after[index]];
    const { error: err } = await sb.rpc('erp_reorder_doc_types', {
      p_scope: scope,
      p_before: before,
      p_after: after,
    });
    busy = false;
    if (err) {
      toast(dbError(err), 'err');
      await load();
      return;
    }
    toast('จัดลำดับหมวดเอกสารแล้ว', 'ok');
    await load();
  }

  load();
}

/** Settings page mount (#/admin/doc-types). */
export function mountDocTypes(el) {
  if (!can('admin')) {
    el.append(
      h(
        'div',
        { class: 'card empty' },
        h('div', { class: 'big' }, icon('lock')),
        h('div', { class: 't' }, 'คุณไม่มีสิทธิ์เปิดหน้านี้'),
        h('div', null, 'การตั้งค่าหมวดเอกสารใช้ได้เฉพาะผู้ดูแลระบบ'),
      ),
    );
    return;
  }
  renderDocTypesManager(el);
}

/* ============================================================ Project Detail "เอกสาร" Section */
export function projectDocumentsSection(project, { onFolderChanged } = {}) {
  ensureDriveStyles();

  const card = h('section', { class: 'card pjd-card', 'aria-label': 'เอกสารโครงการ' });
  const statusBadgeEl = h('span', { class: 'badge gray' }, 'กำลังตรวจสอบ…');
  const headActions = h('div', { class: 'pjd-head-actions' });
  const head = h(
    'div',
    { class: 'pjd-head' },
    h('div', { class: 'pjd-head-title' }, h('h3', null, 'เอกสาร'), statusBadgeEl),
    headActions,
  );

  const linkHost = h('div');
  const contentHost = h('div', { class: 'stack' });
  const manualLink = h(
    'details',
    { class: 'pjd-manual' },
    h('summary', null, 'ลิงก์โฟลเดอร์ของทีม'),
    linkHost,
  );
  card.append(head, contentHost);

  let alive = true;
  const abortCtl = new AbortController();

  let state = {
    loading: true,
    connected: false,
    schemaReady: true,
    types: [],
    files: [],
    error: '',
  };
  let busy = false;
  let busyText = '';
  const pendingUploads = new WeakMap();

  const notifyFolder = (url, id = null) => {
    project.drive_folder_url = url || null;
    project.drive_folder_id = id || null;
    lookup.clear('projects');
    if (typeof onFolderChanged === 'function') onFolderChanged(project.drive_folder_url);
  };

  function renderHeaderActions() {
    headActions.replaceChildren();
    const openBtn = driveOpenButton(state.folderUrl, { small: true });
    if (openBtn) {
      openBtn.lastChild.textContent = 'เปิดโฟลเดอร์กลางของโครงการ';
      headActions.append(openBtn);
    }

    if (can('admin')) {
      headActions.append(
        h(
          'button',
          {
            class: 'btn small',
            type: 'button',
            disabled: busy,
            onclick: () => {
              location.hash = '#/admin/doc-types';
            },
          },
          icon('settings', 'sm'),
          'ตั้งค่าหมวดเอกสาร',
        ),
      );
    }

    if (!state.loading) {
      headActions.append(
        h(
          'button',
          {
            class: 'btn small',
            type: 'button',
            disabled: busy,
            onclick: () => loadAll(),
          },
          icon('refresh', 'sm'),
          'รีเฟรช',
        ),
      );
    }
  }

  function renderLinkBox() {
    linkHost.replaceChildren();
    const currentUrl = project.drive_folder_url || '';

    if (!can('write')) {
      const openBtn = driveOpenButton(currentUrl, { small: true, primary: true });
      linkHost.append(
        h(
          'div',
          { class: 'pjd-link-box' },
          h('div', { class: 'pjd-link-label' }, icon('folder', 'sm'), 'โฟลเดอร์เอกสาร (Google Drive)'),
          openBtn
            ? h(
                'div',
                { class: 'pjd-viewer-link' },
                h('span', { class: 'mono muted truncate' }, currentUrl),
                openBtn,
              )
            : h(
                'div',
                { class: 'muted', style: 'font-size:var(--fs-sm)' },
                'ยังไม่ได้ระบุลิงก์โฟลเดอร์เอกสารสำหรับโครงการนี้',
              ),
        ),
      );
      return;
    }

    const inputId = `pjd-url-${project.id}`;
    const errEl = h('div', { class: 'pjd-link-err', role: 'alert', hidden: true });
    const urlInput = h('input', {
      id: inputId,
      class: 'input',
      type: 'url',
      placeholder: 'https://drive.google.com/drive/folders/...',
      value: currentUrl,
      oninput: () => {
        errEl.hidden = true;
        errEl.textContent = '';
      },
    });

    const saveBtn = h(
      'button',
      { class: 'btn small' + (currentUrl ? '' : ' primary'), type: 'button' },
      'บันทึกลิงก์',
    );
    const clearBtn = currentUrl
      ? h('button', { class: 'btn small ghost', type: 'button' }, 'ล้างลิงก์')
      : null;

    const saveFolderLink = async (rawValue) => {
      if (busy) return;
      const parsed = parseDriveFolderUrl(rawValue);
      if (!parsed.ok) {
        errEl.textContent = parsed.error;
        errEl.hidden = false;
        urlInput.focus();
        return;
      }
      const nextUrl = parsed.empty ? null : parsed.url;
      const nextId = nextUrl && nextUrl === project.drive_folder_url ? project.drive_folder_id || null : null;

      busy = true;
      saveBtn.disabled = true;
      if (clearBtn) clearBtn.disabled = true;
      urlInput.disabled = true;
      try {
        const { data, error } = await sb
          .from('erp_projects')
          .update({ drive_folder_url: nextUrl, drive_folder_id: nextId })
          .eq('id', project.id)
          .select('id')
          .maybeSingle();
        if (error) {
          if (isMissingSchemaObject(error, /drive_folder_url/i)) {
            throw new Error(
              'ฐานข้อมูลยังไม่ได้เพิ่มช่องโฟลเดอร์เอกสาร (0015_project_drive.sql) กรุณาแจ้งผู้ดูแลระบบ',
            );
          }
          throw error;
        }
        if (!data) throw new Error('ยังไม่ได้บันทึก: ไม่พบโครงการนี้ หรือคุณไม่มีสิทธิ์แก้ไข');
        notifyFolder(nextUrl, nextId);
        toast(nextUrl ? 'บันทึกลิงก์โฟลเดอร์เอกสารแล้ว' : 'ล้างลิงก์โฟลเดอร์เอกสารแล้ว', 'ok');
        busy = false;
        renderLinkBox();
        renderHeaderActions();
      } catch (err) {
        busy = false;
        saveBtn.disabled = false;
        if (clearBtn) clearBtn.disabled = false;
        urlInput.disabled = false;
        const msg = dbError(err);
        errEl.textContent = msg;
        errEl.hidden = false;
        toast(msg, 'err');
      }
    };

    saveBtn.addEventListener('click', () => saveFolderLink(urlInput.value));
    urlInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        saveFolderLink(urlInput.value);
      }
    });
    if (clearBtn) {
      clearBtn.addEventListener('click', async () => {
        const ok = await confirmBox(
          'ต้องการล้างลิงก์โฟลเดอร์เอกสารออกจากโครงการนี้ใช่หรือไม่?\n(โฟลเดอร์และไฟล์ใน Google Drive จะไม่ถูกลบ)',
          {
            okText: 'ล้างลิงก์',
            danger: true,
          },
        );
        if (ok) await saveFolderLink('');
      });
    }

    linkHost.append(
      h(
        'div',
        { class: 'pjd-link-box' },
        h(
          'label',
          { class: 'pjd-link-label', for: inputId },
          icon('folder', 'sm'),
          'โฟลเดอร์เอกสาร (Google Drive)',
        ),
        h('div', { class: 'pjd-link-row' }, urlInput, saveBtn, clearBtn, driveOpenButton(currentUrl)),
        errEl,
        h(
          'div',
          { class: 'pjd-link-help' },
          'ลิงก์นี้เปิดโฟลเดอร์ที่ทีมใช้อยู่ ไฟล์ที่แนบด้านล่างจะเก็บตามหมวดใน Drive กลางของบริษัท',
        ),
      ),
    );
  }

  async function handleAttachFiles(docType, fileList, noteText = '') {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length || busy || !can('write') || !state.connected) return;
    if (!state.schemaReady) {
      toast('ฐานข้อมูลยังไม่ได้สร้างตารางหมวดเอกสาร (0016_project_docs.sql) กรุณาแจ้งผู้ดูแลระบบ', 'err');
      return;
    }

    for (const f of files) {
      if (f.size <= 0) {
        toast(`ไฟล์ "${f.name}" ว่างเปล่า ไม่สามารถแนบได้`, 'err');
        return;
      }
      if (f.size > MAX_DRIVE_UPLOAD_BYTES) {
        toast(`ไฟล์ "${f.name}" มีขนาดเกิน 20 MB กรุณาแบ่งไฟล์ก่อนแนบ`, 'err');
        return;
      }
      if (!sanitizeUploadFileName(f.name)) {
        toast(`ชื่อไฟล์ "${f.name}" ไม่ถูกต้อง`, 'err');
        return;
      }
    }

    busy = true;
    let uploadedCount = 0;

    const sendOne = async (f) => {
      const form = new FormData();
      form.set('action', 'upload');
      form.set('owner_type', 'project');
      form.set('project_id', project.id);
      form.set('type_id', docType.id);
      form.set(
        'note',
        String(noteText || '')
          .trim()
          .slice(0, 500),
      );
      form.set('file_name', sanitizeUploadFileName(f.name));
      const pending = pendingUploads.get(f);
      const id = pending?.type === docType.id ? pending.id : crypto.randomUUID();
      pendingUploads.set(f, { id, type: docType.id });
      form.set('attachment_id', id);
      form.set('file', f);

      return invokeDrive(form, { signal: abortCtl.signal });
    };

    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        busyText = `กำลังแนบไฟล์ (${i + 1}/${files.length}) ลงหมวด "${docType.name}": ${f.name}…`;
        renderContent();
        const res = await sendOne(f);
        if (res.folder_url) {
          state.folderUrl = res.folder_url;
        }
        uploadedCount++;
      }
      busy = false;
      busyText = '';
      toast(
        uploadedCount > 1
          ? `แนบไฟล์ในหมวด "${docType.name}" แล้ว ${uploadedCount} ไฟล์`
          : `แนบไฟล์ในหมวด "${docType.name}" แล้ว`,
        'ok',
      );
      renderLinkBox();
      await loadFilesOnly();
    } catch (err) {
      busy = false;
      busyText = '';
      if (!alive || abortCtl.signal.aborted) return;
      if (err?.message !== 'ยกเลิกการแนบไฟล์') {
        toast(
          (uploadedCount ? `บันทึกแล้ว ${uploadedCount}/${files.length} ไฟล์ · ` : '') +
            (err?.message || driveErrorMessage('drive_error')),
          'err',
        );
      }
      await loadFilesOnly();
    }
  }

  async function handleDownloadFile(fileRow, btnEl) {
    if (!state.connected) {
      toast('ยังไม่ได้เชื่อม Google Drive จึงดาวน์โหลดผ่านระบบไม่ได้ในขณะนี้', 'err');
      return;
    }
    const origChildren = [...btnEl.childNodes];
    btnEl.disabled = true;
    btnEl.replaceChildren(
      h('span', { class: 'spinner', style: 'width:13px;height:13px' }),
      ' กำลังดาวน์โหลด…',
    );
    try {
      const blobData = await invokeDrive(
        { action: 'download', owner_type: 'project', project_id: project.id, file_id: fileRow.id },
        { signal: abortCtl.signal },
      );
      if (!(blobData instanceof Blob)) {
        throw new Error('รูปแบบข้อมูลไฟล์ไม่ถูกต้อง');
      }
      const typedBlob = new Blob([blobData], { type: fileRow.mime_type || 'application/octet-stream' });
      saveBlobToDisk(typedBlob, fileRow.name || 'document');
      toast(`ดาวน์โหลด "${fileRow.name}" แล้ว`, 'ok');
    } catch (err) {
      if (!alive || abortCtl.signal.aborted) return;
      toast(err?.message || driveErrorMessage('drive_error'), 'err');
    } finally {
      if (btnEl.isConnected) {
        btnEl.disabled = false;
        btnEl.replaceChildren(...origChildren);
      }
    }
  }

  async function handleEditFileNote(fileRow) {
    if (!can('write') || busy) return;
    const saved = await openForm({
      title: `หมายเหตุไฟล์: ${fileRow.name}`,
      submitText: 'บันทึกหมายเหตุ',
      fields: [
        {
          key: 'note',
          label: 'หมายเหตุประกอบไฟล์',
          type: 'text',
          full: true,
          maxlength: 500,
          placeholder: 'เช่น ฉบับแก้ไขครั้งที่ 2 ตามประกาศกรมฯ',
        },
      ],
      values: { note: fileRow.note || '' },
      onSubmit: async (vals) => {
        const note = String(vals.note || '').trim();
        const { data, error } = await sb
          .from('erp_files')
          .update({ note })
          .eq('id', fileRow.id)
          .eq('updated_at', fileRow.updated_at)
          .select('id')
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('รายการเปลี่ยนไปแล้ว กรุณาเปิดข้อมูลล่าสุด ข้อความที่กรอกยังอยู่');
      },
    });
    if (saved) {
      toast('บันทึกหมายเหตุไฟล์แล้ว', 'ok');
      await loadFilesOnly();
    }
  }

  async function handleTrashFile(fileRow) {
    if (busy || !can('delete')) return;
    const ok = await confirmBox(`ยืนยันย้ายไฟล์ "${fileRow.name}" ไปที่ถังขยะใน Google Drive ใช่หรือไม่?`, {
      okText: 'ย้ายลงถังขยะ',
      danger: true,
    });
    if (!ok) return;

    busy = true;
    busyText = `กำลังย้าย "${fileRow.name}" ลงถังขยะ…`;
    renderContent();
    try {
      await invokeDrive(
        { action: 'trash', owner_type: 'project', project_id: project.id, file_id: fileRow.id },
        { signal: abortCtl.signal },
      );
      busy = false;
      busyText = '';
      toast(`ย้ายไฟล์ "${fileRow.name}" ลงถังขยะแล้ว`, 'ok');
      await loadFilesOnly();
    } catch (err) {
      busy = false;
      busyText = '';
      if (!alive || abortCtl.signal.aborted) return;
      toast(err?.message || driveErrorMessage('drive_error'), 'err');
      renderContent();
    }
  }

  function buildFileRow(f) {
    const dlBtn = h(
      'button',
      {
        class: 'btn small primary',
        type: 'button',
        disabled: busy || !state.connected,
        title: state.connected
          ? `ดาวน์โหลด ${f.name}`
          : 'ต้องเชื่อม Google Drive ก่อนจึงจะดาวน์โหลดผ่านระบบได้',
      },
      icon('download', 'sm'),
      'ดาวน์โหลด',
    );
    dlBtn.addEventListener('click', () => handleDownloadFile(f, dlBtn));

    const fileUrl = safeDriveWebUrl(f.drive_file_id, f.drive_url);
    const openInDrive = fileUrl
      ? h(
          'a',
          {
            class: 'btn small',
            href: fileUrl,
            target: '_blank',
            rel: 'noopener noreferrer',
          },
          'เปิดใน Drive',
        )
      : null;

    const noteBtn = can('write')
      ? h(
          'button',
          {
            class: 'btn small ghost',
            type: 'button',
            disabled: busy,
            title: 'แก้ไขหมายเหตุไฟล์',
            onclick: () => handleEditFileNote(f),
          },
          icon('edit', 'sm'),
          f.note ? 'แก้หมายเหตุ' : 'เพิ่มหมายเหตุ',
        )
      : null;

    const trashBtn = can('delete')
      ? h(
          'button',
          {
            class: 'btn small danger',
            type: 'button',
            disabled: busy,
            onclick: () => handleTrashFile(f),
          },
          icon('trash', 'sm'),
          'ย้ายลงถังขยะ',
        )
      : null;

    const metaParts = [
      formatDriveBytes(f.size_bytes),
      fmt.dateTime(f.created_at),
      f.uploaded_by_name ? `ผู้อัปโหลด: ${f.uploaded_by_name}` : '',
    ].filter(Boolean);

    return h(
      'div',
      { class: 'pjd-file-row' },
      h(
        'div',
        { class: 'pjd-file-main' },
        h(
          'div',
          { class: 'pjd-file-name-line' },
          icon('quote', 'sm'),
          h('span', { class: 'pjd-file-name' }, f.name),
        ),
        f.note ? h('div', { class: 'pjd-file-note' }, `หมายเหตุ: ${f.note}`) : null,
        h('div', { class: 'pjd-file-meta' }, metaParts.join(' · ')),
      ),
      h('div', { class: 'pjd-file-actions' }, dlBtn, openInDrive, noteBtn, trashBtn),
    );
  }

  function buildTypeBlock(docType) {
    const files = docType.files || [];
    const hasFiles = files.length > 0;
    const blockId = `pjd-type-${docType.id}`;

    let attachControls = null;
    let fileInput = null;
    let noteInput = null;

    if (can('write')) {
      if (state.connected && state.schemaReady) {
        noteInput = h('input', {
          class: 'input small pjd-note-input',
          type: 'text',
          maxlength: 500,
          disabled: busy || !state.schemaReady || docType.active === false,
          placeholder: 'หมายเหตุไฟล์ (ไม่บังคับ)…',
          'aria-label': `หมายเหตุไฟล์สำหรับหมวด ${docType.name}`,
        });
        fileInput = h('input', {
          type: 'file',
          multiple: true,
          hidden: true,
          onchange: (e) => {
            const chosen = e.target.files;
            if (chosen?.length) handleAttachFiles(docType, chosen, noteInput?.value || '');
            e.target.value = '';
          },
        });
        attachControls =
          docType.active === false
            ? h('span', { class: 'badge gray' }, 'หมวดที่ซ่อนไว้ (เก็บไฟล์เดิม)')
            : h(
                'div',
                { class: 'pjd-attach-bar' },
                fileInput,
                noteInput,
                h(
                  'button',
                  {
                    class: 'btn small primary',
                    type: 'button',
                    disabled: busy,
                    onclick: () => fileInput.click(),
                  },
                  icon('upload', 'sm'),
                  'แนบไฟล์',
                ),
              );
      } else {
        attachControls = h(
          'div',
          { class: 'pjd-attach-bar' },
          h('span', { class: 'badge gray' }, state.error ? 'ตรวจสอบไม่ได้' : 'ยังไม่ได้เชื่อม Google Drive'),
          h(
            'button',
            {
              class: 'btn small',
              type: 'button',
              disabled: true,
              title: 'ต้องตั้งค่าเชื่อมต่อ Google Drive ก่อนจึงจะแนบไฟล์แยกหมวดได้',
            },
            icon('upload', 'sm'),
            'แนบไฟล์',
          ),
        );
      }
    } else if (docType.active === false) {
      attachControls = h('span', { class: 'badge gray' }, 'หมวดที่ซ่อนไว้');
    }

    const block = h(
      'div',
      {
        id: blockId,
        class: `pjd-type-block${hasFiles ? ' has-files' : ''}`,
      },
      h(
        'div',
        { class: 'pjd-type-head' },
        h(
          'div',
          { class: 'pjd-type-info' },
          h(
            'div',
            { class: 'pjd-type-title-row' },
            h(
              'span',
              { class: `pjd-type-mark${hasFiles ? ' done' : ''}`, 'aria-hidden': 'true' },
              hasFiles ? icon('check', 'sm') : icon('dot', 'sm'),
            ),
            h('h4', { class: 'pjd-type-title' }, docType.name),
            h(
              'span',
              { class: `badge ${hasFiles ? 'green' : 'gray'}` },
              hasFiles ? `${files.length} ไฟล์` : 'ยังไม่มีไฟล์',
            ),
          ),
          docType.hint ? h('p', { class: 'pjd-type-hint' }, docType.hint) : null,
          can('write') && state.connected && docType.active !== false
            ? h(
                'div',
                { class: 'pjd-drop-caption' },
                'ลากไฟล์หลายไฟล์มาวางในกรอบหมวดนี้ได้ทันที (สูงสุดไฟล์ละ 20 MB)',
              )
            : null,
        ),
        attachControls,
      ),
      hasFiles ? h('div', { class: 'pjd-file-list' }, files.map(buildFileRow)) : null,
    );

    if (can('write') && state.connected && docType.active !== false) {
      let dragDepth = 0;
      block.addEventListener('dragenter', (ev) => {
        ev.preventDefault();
        if (busy) return;
        dragDepth++;
        block.classList.add('is-dragover');
      });
      block.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        if (!busy && ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      });
      block.addEventListener('dragleave', (ev) => {
        ev.preventDefault();
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) block.classList.remove('is-dragover');
      });
      block.addEventListener('drop', (ev) => {
        ev.preventDefault();
        dragDepth = 0;
        block.classList.remove('is-dragover');
        if (busy) return;
        const dropped = ev.dataTransfer?.files;
        if (dropped?.length) handleAttachFiles(docType, dropped, noteInput?.value || '');
      });
    }

    return block;
  }

  function renderContent() {
    contentHost.replaceChildren();

    if (state.loading) {
      statusBadgeEl.className = 'badge gray';
      statusBadgeEl.textContent = 'กำลังตรวจสอบ…';
      renderHeaderActions();
      contentHost.append(
        h(
          'div',
          { class: 'loading', style: 'padding:20px 12px' },
          h('span', { class: 'spinner' }),
          ' กำลังโหลดรายการเอกสารโครงการ…',
        ),
      );
      return;
    }

    statusBadgeEl.className = state.connected ? 'badge blue' : 'badge gray';
    statusBadgeEl.textContent = state.connected
      ? 'ตั้งค่า Google Drive แล้ว'
      : state.error
        ? 'ตรวจสอบไม่ได้'
        : 'ยังไม่ได้เชื่อม Google Drive';
    renderHeaderActions();

    if (busy && busyText) {
      contentHost.append(
        h(
          'div',
          { class: 'alert info', role: 'status' },
          h('span', { class: 'spinner', style: 'width:16px;height:16px' }),
          h('span', null, busyText),
        ),
      );
    }

    if (!state.connected && !state.error) {
      contentHost.append(
        h(
          'div',
          { class: 'pjd-status-note' },
          h('span', { class: 'pjd-status-ico', 'aria-hidden': 'true' }, icon('info')),
          h(
            'div',
            { class: 'pjd-status-body' },
            h('b', null, 'ยังไม่ได้เชื่อม Google Drive'),
            h('span', null, 'ระหว่างรอผู้ดูแลเชื่อมต่อ คุณยังใช้ลิงก์โฟลเดอร์ของทีมได้'),
          ),
        ),
      );
    }

    if (state.error) {
      contentHost.append(
        h(
          'div',
          { class: 'alert warn' },
          icon('alert'),
          h('div', { style: 'flex:1' }, state.error),
          h('button', { class: 'btn small', type: 'button', onclick: () => loadAll() }, 'ลองใหม่'),
        ),
      );
    }

    const summary = summarizeDocTypes(state.types, state.files);

    // 1. One-glance checklist at the top
    if (summary.checklist.length > 0) {
      const checklistEl = h(
        'div',
        { class: 'pjd-checklist-box' },
        h(
          'div',
          { class: 'pjd-checklist-head' },
          h('span', { class: 'pjd-checklist-title' }, 'ความครบถ้วนของเอกสารตามหมวด'),
          h(
            'span',
            { class: 'pjd-checklist-summary' },
            `มีเอกสารแล้ว ${summary.filledTypeCount} / ${summary.totalActiveTypes} หมวด · รวม ${summary.totalFileCount} ไฟล์`,
          ),
        ),
        h(
          'div',
          { class: 'pjd-checklist' },
          summary.checklist.map((item) =>
            h(
              'button',
              {
                type: 'button',
                class: `pjd-check-pill${item.hasFiles ? ' has' : ' missing'}`,
                onclick: () => {
                  const target = card.querySelector(`#pjd-type-${CSS.escape(String(item.id))}`);
                  if (target) {
                    target.scrollIntoView({
                      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
                      block: 'start',
                    });
                    target.classList.add('is-flash');
                    setTimeout(() => target.classList.remove('is-flash'), 900);
                  }
                },
              },
              icon(item.hasFiles ? 'check' : 'dot', 'sm'),
              h('span', null, item.name),
              h('span', { class: 'pjd-pill-count' }, item.hasFiles ? `${item.count}` : 'ยังไม่มี'),
            ),
          ),
        ),
      );
      contentHost.append(checklistEl);
    }

    if (can('write') || project.drive_folder_url) contentHost.append(manualLink);

    // 2. Per-type document blocks
    if (!summary.visibleTypes.length) {
      contentHost.append(
        h(
          'div',
          { class: 'card empty' },
          h('div', { class: 'big' }, icon('folder')),
          h('div', { class: 't' }, 'ยังไม่มีหมวดเอกสารที่เปิดใช้งาน'),
          can('admin')
            ? h('div', null, 'กดปุ่ม "ตั้งค่าหมวดเอกสาร" ด้านบนเพื่อเปิดแสดงหรือเพิ่มหมวดเอกสาร')
            : null,
        ),
      );
      return;
    }

    contentHost.append(h('div', { class: 'pjd-types-stack' }, summary.visibleTypes.map(buildTypeBlock)));
  }

  async function readTypesAndFiles() {
    async function pages(table, configure) {
      const all = [];
      for (let start = 0; ; start += 200) {
        const { data, error } = await configure(sb.from(table).select('*'))
          .order('id')
          .range(start, start + 199)
          .abortSignal(abortCtl.signal);
        if (error) throw error;
        all.push(...data);
        if (data.length < 200) return all;
      }
    }
    let schemaReady = true;
    const [types, files] = await Promise.all([
      pages('erp_doc_types', (q) => q.eq('scope', 'project').order('sort_order').order('created_at')).catch(
        (err) => {
          if (!isMissingSchemaObject(err, /erp_doc_types/i)) throw err;
          schemaReady = false;
          return DEFAULT_PROJECT_DOC_TYPES;
        },
      ),
      pages('erp_files', (q) =>
        q
          .eq('owner_type', 'project')
          .eq('owner_id', project.id)
          .is('deleted_at', null)
          .order('created_at', { ascending: false }),
      ).catch((err) => {
        if (!isMissingSchemaObject(err, /erp_files/i)) throw err;
        schemaReady = false;
        return [];
      }),
    ]);
    return { schemaReady, types, files };
  }

  async function loadFilesOnly() {
    try {
      const { schemaReady, types, files } = await readTypesAndFiles();
      if (!alive || abortCtl.signal.aborted) return;
      state = { ...state, schemaReady, types, files, error: '' };
      renderContent();
    } catch (err) {
      if (!alive || abortCtl.signal.aborted) return;
      state = { ...state, error: dbError(err) };
      renderContent();
    }
  }

  async function loadAll() {
    state = { ...state, loading: true, error: '' };
    renderContent();
    try {
      const [dbData, statusRes] = await Promise.all([
        readTypesAndFiles(),
        invokeDrive({ action: 'status', project_id: project.id }, { signal: abortCtl.signal }).catch(
          (err) => ({ connected: false, error: err.message }),
        ),
      ]);
      if (!alive || abortCtl.signal.aborted) return;
      state = {
        loading: false,
        connected: Boolean(statusRes?.connected),
        folderUrl: statusRes?.folder_url || null,
        schemaReady: dbData.schemaReady,
        types: dbData.types,
        files: dbData.files,
        error:
          statusRes.error ||
          (!dbData.schemaReady ? 'ยังไม่ได้เปิดใช้งานทะเบียนไฟล์ กรุณาแจ้งผู้ดูแลระบบ' : ''),
      };
      renderContent();
    } catch (err) {
      if (!alive || abortCtl.signal.aborted) return;
      state = {
        ...state,
        loading: false,
        types: state.types.length ? state.types : DEFAULT_PROJECT_DOC_TYPES.map((t) => ({ ...t })),
        error: dbError(err),
      };
      renderContent();
    }
  }

  renderLinkBox();
  loadAll();

  const cleanup = () => {
    alive = false;
    abortCtl.abort();
  };
  return { el: card, cleanup };
}
