// Project Google Drive link & documents UI (erp/modules/project-drive-view.js).
// Level A: immediate folder URL field + "เปิดโฟลเดอร์เอกสาร" button (works without Google secrets).
// Level B: full folder creation, file listing, drag-and-drop upload, and admin/manager trash via erp-drive.

import { sb, can, h, icon, toast, confirmBox, dataTable, lookup, fmt, dbError } from '../core.js';
import {
  MAX_DRIVE_UPLOAD_BYTES,
  parseDriveFolderUrl,
  validateDriveFolderUrl,
  sanitizeUploadFileName,
  formatDriveBytes,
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

/**
 * Compute database patch columns for openProjectForm() onSubmit.
 * Keeps compatibility with databases where 0015_project_drive.sql has not been applied yet when blank.
 */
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

/** Safe external anchor button "เปิดโฟลเดอร์เอกสาร", or null when the project has no valid Drive folder URL. */
export function driveOpenButton(rawUrl, { small = true, primary = false, stopRow = false } = {}) {
  const parsed = parseDriveFolderUrl(rawUrl);
  if (!parsed.ok || parsed.empty || !parsed.url) return null;
  const cls = ['btn', small ? 'small' : '', primary ? 'primary' : 'subtle', 'pjd-open-btn'].filter(Boolean).join(' ');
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

async function invokeDrive(body, { signal } = {}) {
  try {
    const { data, error } = await sb.functions.invoke('erp-drive', { body, signal });
    if (error) {
      const status = error?.context?.status;
      let code = null;
      try {
        const errJson = await error.context.clone().json();
        code = typeof errJson?.code === 'string' ? errJson.code : null;
      } catch { /* non-JSON gateway response */ }

      // Function not deployed yet on this environment: treat read checks cleanly as "not connected".
      const isReadProbe = !(body instanceof FormData) && (body?.action === 'list' || body?.action === 'status');
      if (isReadProbe && (status === 404 || (!code && !status))) {
        return { ok: true, connected: false, has_folder: false, files: [] };
      }
      if (code) throw new Error(driveErrorMessage(code));
      if (status === 401) throw new Error(driveErrorMessage('session_expired'));
      if (status === 403) throw new Error(driveErrorMessage('not_allowed'));
      if (status === 413) throw new Error(driveErrorMessage('too_large'));
      throw new Error(driveErrorMessage('drive_error'));
    }
    if (!data || typeof data !== 'object') {
      throw new Error(driveErrorMessage('drive_error'));
    }
    if (data.ok === false) {
      throw new Error(driveErrorMessage(data.code));
    }
    return data;
  } catch (err) {
    if (signal?.aborted) throw err;
    throw err instanceof Error ? err : new Error(driveErrorMessage('drive_error'));
  }
}

function schemaMissingDriveColumn(err) {
  const msg = `${err?.message || ''} ${err?.details || ''}`;
  return err?.code === '42703' || err?.code === 'PGRST204' || /drive_folder_url/i.test(msg);
}

/**
 * Build the "เอกสาร" card on the Project Detail page (#/projects/list/<id>).
 * Calls onFolderChanged(newUrl) whenever the project's Drive folder URL is updated inline or created by erp-drive.
 */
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
  const driveHost = h('div', { class: 'stack' });
  card.append(head, linkHost, driveHost);

  let alive = true;
  const abortCtl = new AbortController();

  let driveState = {
    loading: true,
    connected: false,
    hasFolder: false,
    externalLinkOnly: false,
    files: [],
    error: '',
  };
  let busy = false;

  const notifyFolder = (url, id = null) => {
    project.drive_folder_url = url || null;
    project.drive_folder_id = id || null;
    lookup.clear('projects');
    if (typeof onFolderChanged === 'function') onFolderChanged(project.drive_folder_url);
  };

  function renderHeaderActions() {
    headActions.replaceChildren();
    const openBtn = driveOpenButton(project.drive_folder_url, { small: true, primary: Boolean(project.drive_folder_url) });
    if (openBtn) headActions.append(openBtn);
    if (driveState.connected && !driveState.loading) {
      headActions.append(
        h(
          'button',
          {
            class: 'btn small',
            type: 'button',
            disabled: busy,
            onclick: () => loadDriveFiles(),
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
            ? h('div', { class: 'pjd-viewer-link' }, h('span', { class: 'mono muted truncate' }, currentUrl), openBtn)
            : h('div', { class: 'muted', style: 'font-size:var(--fs-sm,13px)' }, 'ยังไม่ได้ระบุลิงก์โฟลเดอร์เอกสารสำหรับโครงการนี้'),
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
      oninput: () => { errEl.hidden = true; errEl.textContent = ''; },
    });

    const saveBtn = h('button', { class: 'btn small' + (currentUrl ? '' : ' primary'), type: 'button' }, 'บันทึกลิงก์');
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
          if (schemaMissingDriveColumn(error)) {
            throw new Error('ฐานข้อมูลยังไม่ได้เพิ่มช่องโฟลเดอร์เอกสาร (0015_project_drive.sql) กรุณาแจ้งผู้ดูแลระบบ');
          }
          throw error;
        }
        if (!data) throw new Error('ยังไม่ได้บันทึก: ไม่พบโครงการนี้ หรือคุณไม่มีสิทธิ์แก้ไข');
        notifyFolder(nextUrl, nextId);
        toast(nextUrl ? 'บันทึกลิงก์โฟลเดอร์เอกสารแล้ว' : 'ล้างลิงก์โฟลเดอร์เอกสารแล้ว', 'ok');
        busy = false;
        renderLinkBox();
        renderHeaderActions();
        if (driveState.connected) await loadDriveFiles();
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
        const ok = await confirmBox('ต้องการล้างลิงก์โฟลเดอร์เอกสารออกจากโครงการนี้ใช่หรือไม่?\n(โฟลเดอร์และไฟล์ใน Google Drive จะไม่ถูกลบ)', {
          okText: 'ล้างลิงก์',
          danger: true,
        });
        if (ok) await saveFolderLink('');
      });
    }

    linkHost.append(
      h(
        'div',
        { class: 'pjd-link-box' },
        h('label', { class: 'pjd-link-label', for: inputId }, icon('folder', 'sm'), 'โฟลเดอร์เอกสาร (Google Drive)'),
        h('div', { class: 'pjd-link-row' }, urlInput, saveBtn, clearBtn),
        errEl,
        h(
          'div',
          { class: 'pjd-link-help' },
          'วางลิงก์โฟลเดอร์จาก Google Drive (เช่น https://drive.google.com/drive/folders/...) เพื่อให้ทุกคนกดเปิดโฟลเดอร์เอกสารได้ทันที',
        ),
      ),
    );
  }

  async function handleCreateFolder() {
    if (busy || !can('write')) return;
    if (project.drive_folder_url && driveState.externalLinkOnly) {
      const ok = await confirmBox(
        'โครงการนี้มีลิงก์โฟลเดอร์ที่วางเองอยู่แล้ว\nต้องการสร้างโฟลเดอร์ใหม่ใน Google Drive ของระบบแทนลิงก์เดิมใช่หรือไม่? (โฟลเดอร์เดิมใน Google Drive จะไม่ถูกลบ)',
        { okText: 'สร้างโฟลเดอร์ในระบบ' },
      );
      if (!ok) return;
    }
    busy = true;
    renderDriveArea('กำลังสร้างโฟลเดอร์โครงการใน Google Drive…');
    try {
      const res = await invokeDrive({ action: 'ensure_folder', project_id: project.id }, { signal: abortCtl.signal });
      notifyFolder(res.folder_url, res.folder_id);
      toast(res.created ? 'สร้างโฟลเดอร์เอกสารของโครงการแล้ว' : 'เชื่อมต่อโฟลเดอร์เอกสารของโครงการแล้ว', 'ok');
      busy = false;
      renderLinkBox();
      await loadDriveFiles();
    } catch (err) {
      busy = false;
      if (!alive || abortCtl.signal.aborted) return;
      toast(err.message || driveErrorMessage('drive_error'), 'err');
      renderDriveArea();
    }
  }

  async function handleFilesUpload(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length || busy || !can('write')) return;

    for (const f of files) {
      if (f.size <= 0) {
        toast(`ไฟล์ "${f.name}" ว่างเปล่า ไม่สามารถอัปโหลดได้`, 'err');
        return;
      }
      if (f.size > MAX_DRIVE_UPLOAD_BYTES) {
        toast(`ไฟล์ "${f.name}" มีขนาดเกิน 20 MB กรุณากด "เปิดโฟลเดอร์เอกสาร" เพื่ออัปโหลดใน Google Drive โดยตรง`, 'err');
        return;
      }
      if (!sanitizeUploadFileName(f.name)) {
        toast(`ชื่อไฟล์ "${f.name}" ไม่ถูกต้อง`, 'err');
        return;
      }
    }

    busy = true;
    let uploadedCount = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        renderDriveArea(`กำลังอัปโหลดไฟล์ (${i + 1}/${files.length}): ${f.name}…`);
        const form = new FormData();
        form.set('action', 'upload');
        form.set('project_id', project.id);
        form.set('file_name', sanitizeUploadFileName(f.name));
        form.set('file', f);
        const res = await invokeDrive(form, { signal: abortCtl.signal });
        if (res.folder_url) {
          notifyFolder(res.folder_url, res.folder_id);
        }
        uploadedCount++;
      }
      toast(uploadedCount > 1 ? `อัปโหลดสำเร็จ ${uploadedCount} ไฟล์` : 'อัปโหลดไฟล์ขึ้น Google Drive แล้ว', 'ok');
      busy = false;
      renderLinkBox();
      await loadDriveFiles();
    } catch (err) {
      busy = false;
      if (!alive || abortCtl.signal.aborted) return;
      toast(err.message || driveErrorMessage('drive_error'), 'err');
      if (uploadedCount > 0) await loadDriveFiles();
      else renderDriveArea();
    }
  }

  async function handleTrashFile(file) {
    if (busy || !can('delete')) return;
    const ok = await confirmBox(`ยืนยันย้ายไฟล์ "${file.name}" ไปที่ถังขยะใน Google Drive ใช่หรือไม่?`, {
      okText: 'ย้ายลงถังขยะ',
      danger: true,
    });
    if (!ok) return;

    busy = true;
    renderDriveArea(`กำลังย้าย "${file.name}" ลงถังขยะ…`);
    try {
      await invokeDrive({ action: 'trash', project_id: project.id, file_id: file.id }, { signal: abortCtl.signal });
      toast(`ย้ายไฟล์ "${file.name}" ลงถังขยะแล้ว`, 'ok');
      busy = false;
      await loadDriveFiles();
    } catch (err) {
      busy = false;
      if (!alive || abortCtl.signal.aborted) return;
      toast(err.message || driveErrorMessage('drive_error'), 'err');
      renderDriveArea();
    }
  }

  function buildDropzone(busyLabel = '') {
    if (!can('write')) return null;
    const fileInput = h('input', {
      type: 'file',
      multiple: true,
      hidden: true,
      onchange: (e) => {
        const chosen = e.target.files;
        if (chosen?.length) handleFilesUpload(chosen);
        e.target.value = '';
      },
    });
    const pickBtn = h(
      'button',
      { class: 'btn primary small', type: 'button', disabled: busy, onclick: () => fileInput.click() },
      icon('upload', 'sm'),
      'เลือกไฟล์อัปโหลด',
    );
    const zone = h(
      'div',
      { class: 'pjd-dropzone' + (busy ? ' is-busy' : '') },
      fileInput,
      h(
        'div',
        { class: 'pjd-drop-info' },
        h('span', { class: 'pjd-status-ico', 'aria-hidden': 'true' }, busyLabel ? h('span', { class: 'spinner' }) : icon('upload')),
        h(
          'div',
          null,
          h('div', { class: 'pjd-drop-title' }, busyLabel || 'ลากไฟล์มาวางที่นี่ หรือกดปุ่มเพื่ออัปโหลดเอกสาร'),
          h(
            'div',
            { class: 'pjd-drop-sub' },
            driveState.hasFolder
              ? 'รองรับทุกประเภทไฟล์ สูงสุดไฟล์ละ 20 MB · จัดเก็บในโฟลเดอร์ Google Drive ของโครงการนี้'
              : 'สูงสุดไฟล์ละ 20 MB · ระบบจะสร้างโฟลเดอร์โครงการใน Google Drive ให้อัตโนมัติเมื่ออัปโหลดครั้งแรก',
          ),
        ),
      ),
      pickBtn,
    );

    let dragDepth = 0;
    zone.addEventListener('dragenter', (ev) => {
      ev.preventDefault();
      if (busy) return;
      dragDepth++;
      zone.classList.add('is-dragover');
    });
    zone.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      if (!busy && ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
    });
    zone.addEventListener('dragleave', (ev) => {
      ev.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) zone.classList.remove('is-dragover');
    });
    zone.addEventListener('drop', (ev) => {
      ev.preventDefault();
      dragDepth = 0;
      zone.classList.remove('is-dragover');
      if (busy) return;
      const dropped = ev.dataTransfer?.files;
      if (dropped?.length) handleFilesUpload(dropped);
    });
    return zone;
  }

  function renderDriveArea(busyLabel = '') {
    driveHost.replaceChildren();

    if (driveState.loading) {
      statusBadgeEl.className = 'badge gray';
      statusBadgeEl.textContent = 'กำลังตรวจสอบ…';
      renderHeaderActions();
      driveHost.append(h('div', { class: 'loading', style: 'padding:20px 12px' }, h('span', { class: 'spinner' }), ' กำลังตรวจสอบการเชื่อมต่อ Google Drive…'));
      return;
    }

    if (!driveState.connected) {
      statusBadgeEl.className = 'badge gray';
      statusBadgeEl.textContent = 'ยังไม่ได้เชื่อม Google Drive';
      renderHeaderActions();
      driveHost.append(
        h(
          'div',
          { class: 'pjd-status-note' },
          h('span', { class: 'pjd-status-ico', 'aria-hidden': 'true' }, icon('info')),
          h(
            'div',
            { class: 'pjd-status-body' },
            h('b', null, 'ยังไม่ได้เชื่อม Google Drive'),
            h(
              'span',
              null,
              'สามารถวางลิงก์โฟลเดอร์เอกสารด้านบนเพื่อให้ทีมกดเปิดโฟลเดอร์ได้ทันที — เมื่อผู้ดูแลระบบตั้งค่าเชื่อมต่อ Google Drive ตามคู่มือแล้ว จะสร้างโฟลเดอร์ประจำโครงการอัตโนมัติ อัปโหลดไฟล์แบบลากวาง และดูรายชื่อไฟล์จากหน้านี้ได้',
            ),
          ),
        ),
      );
      return;
    }

    statusBadgeEl.className = 'badge blue';
    statusBadgeEl.textContent = 'เชื่อม Google Drive แล้ว';
    renderHeaderActions();

    if (driveState.error) {
      driveHost.append(
        h(
          'div',
          { class: 'alert warn' },
          icon('alert'),
          h('div', { style: 'flex:1' }, driveState.error),
          h('button', { class: 'btn small', type: 'button', onclick: () => loadDriveFiles() }, 'ลองใหม่'),
        ),
      );
      return;
    }

    if (!driveState.hasFolder) {
      if (driveState.externalLinkOnly) {
        driveHost.append(
          h(
            'div',
            { class: 'pjd-status-note' },
            h('span', { class: 'pjd-status-ico', 'aria-hidden': 'true' }, icon('folder')),
            h(
              'div',
              { class: 'pjd-status-body' },
              h('b', null, 'ลิงก์ปัจจุบันเป็นโฟลเดอร์ที่วางเองภายนอกระบบ'),
              h(
                'span',
                null,
                'กดปุ่ม "เปิดโฟลเดอร์เอกสาร" เพื่อเปิดดูไฟล์ใน Google Drive ได้ตามปกติ หากต้องการอัปโหลดและแสดงรายชื่อไฟล์บนหน้านี้ สามารถกดสร้างโฟลเดอร์โครงการภายใต้ Google Drive ของระบบได้',
              ),
              can('write')
                ? h(
                    'div',
                    { class: 'pjd-status-actions' },
                    h(
                      'button',
                      { class: 'btn small primary', type: 'button', disabled: busy, onclick: handleCreateFolder },
                      icon('plus', 'sm'),
                      'สร้างโฟลเดอร์โครงการอัตโนมัติ',
                    ),
                  )
                : null,
            ),
          ),
        );
        return;
      }

      const dropzone = buildDropzone(busyLabel);
      if (dropzone) driveHost.append(dropzone);

      driveHost.append(
        h(
          'div',
          { class: 'card empty pjd-empty-files' },
          h('div', { class: 'big' }, icon('folder')),
          h('div', { class: 't' }, 'ยังไม่มีโฟลเดอร์เอกสารในระบบสำหรับโครงการนี้'),
          h(
            'div',
            null,
            can('write')
              ? `กดปุ่มด้านล่างเพื่อสร้างโฟลเดอร์ "${project.code} — ${project.name}" ใน Google Drive อัตโนมัติ หรือลากไฟล์มาวางด้านบน`
              : 'ผู้จัดการหรือพนักงานสามารถกดสร้างโฟลเดอร์เอกสารของโครงการนี้ได้',
          ),
          can('write')
            ? h(
                'div',
                { style: 'margin-top:12px' },
                h(
                  'button',
                  { class: 'btn primary small', type: 'button', disabled: busy, onclick: handleCreateFolder },
                  icon('folder', 'sm'),
                  'สร้างโฟลเดอร์โครงการอัตโนมัติ',
                ),
              )
            : null,
        ),
      );
      return;
    }

    const dropzone = buildDropzone(busyLabel);
    if (dropzone) driveHost.append(dropzone);

    if (!driveState.files.length) {
      driveHost.append(
        h(
          'div',
          { class: 'card empty pjd-empty-files' },
          h('div', { class: 'big' }, icon('inbox')),
          h('div', { class: 't' }, 'ยังไม่มีไฟล์ในโฟลเดอร์เอกสารของโครงการนี้'),
          h('div', null, can('write') ? 'ลากไฟล์มาวางในกรอบด้านบน หรือกด "เลือกไฟล์อัปโหลด"' : 'ยังไม่มีเอกสารที่อัปโหลดไว้ในโฟลเดอร์นี้'),
        ),
      );
      return;
    }

    const tableHost = h('div', { class: 'pjd-files-host' });
    const columns = [
      {
        key: 'name',
        label: 'ชื่อไฟล์',
        format: (v, row) =>
          row.url
            ? h(
                'a',
                { class: 'pjd-file-link', href: row.url, target: '_blank', rel: 'noopener noreferrer' },
                icon('quote', 'sm'),
                v,
              )
            : h('span', null, v),
      },
      {
        key: 'size',
        label: 'ขนาด',
        align: 'right',
        width: '110px',
        format: (v) => formatDriveBytes(v),
      },
      {
        key: 'modified_at',
        label: 'วันที่อัปโหลด',
        width: '165px',
        format: (v, row) => fmt.dateTime(v || row.uploaded_at),
      },
      {
        key: 'uploader',
        label: 'ผู้อัปโหลด',
        width: '160px',
        format: (v) => v || '—',
      },
      {
        key: '_actions',
        label: '',
        align: 'right',
        sortable: false,
        format: (_v, row) =>
          h(
            'div',
            { class: 'pj-row-actions' },
            row.url
              ? h(
                  'a',
                  {
                    class: 'btn small subtle',
                    href: row.url,
                    target: '_blank',
                    rel: 'noopener noreferrer',
                  },
                  'เปิดใน Drive',
                )
              : null,
            can('delete')
              ? h(
                  'button',
                  {
                    class: 'btn small danger',
                    type: 'button',
                    disabled: busy,
                    onclick: () => handleTrashFile(row),
                  },
                  'ย้ายลงถังขยะ',
                )
              : null,
          ),
      },
    ];

    dataTable(tableHost, {
      columns,
      rows: driveState.files,
      search: driveState.files.length > 5 ? ['name', 'uploader'] : null,
      pageSize: 20,
      empty: 'ยังไม่มีไฟล์ในโฟลเดอร์เอกสาร',
    });
    driveHost.append(tableHost);
  }

  async function loadDriveFiles() {
    driveState = { ...driveState, loading: true, error: '' };
    renderDriveArea();
    try {
      const res = await invokeDrive({ action: 'list', project_id: project.id }, { signal: abortCtl.signal });
      if (!alive || abortCtl.signal.aborted) return;
      if (res.connected && res.has_folder && res.folder_url && res.folder_url !== project.drive_folder_url) {
        notifyFolder(res.folder_url, res.folder_id);
        renderLinkBox();
      }
      driveState = {
        loading: false,
        connected: Boolean(res.connected),
        hasFolder: Boolean(res.has_folder),
        externalLinkOnly: Boolean(res.external_link_only),
        files: Array.isArray(res.files) ? res.files : [],
        error: '',
      };
      renderDriveArea();
    } catch (err) {
      if (!alive || abortCtl.signal.aborted) return;
      driveState = {
        loading: false,
        connected: true,
        hasFolder: false,
        externalLinkOnly: false,
        files: [],
        error: err.message || driveErrorMessage('drive_error'),
      };
      renderDriveArea();
    }
  }

  renderLinkBox();
  loadDriveFiles();

  const cleanup = () => {
    alive = false;
    abortCtl.abort();
  };
  return { el: card, cleanup };
}
