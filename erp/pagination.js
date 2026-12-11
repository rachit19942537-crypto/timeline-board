const labels = {
  first: ['« หน้าแรก', 'ไปหน้าแรก'],
  previous: ['‹ ก่อนหน้า', 'ไปหน้าก่อนหน้า'],
  next: ['ถัดไป ›', 'ไปหน้าถัดไป'],
  last: ['หน้าสุดท้าย »', 'ไปหน้าสุดท้าย'],
};

// Preserve each view's button or link styling and click behavior.
export function pageControl(key, make) {
  const [text, label] = labels[key];
  const control = make(text);
  control.setAttribute('aria-label', label);
  return control;
}

// Indices are zero-based, including the destination passed to the view.
export function pageControls(page, pages, status, make) {
  const control = (key, target, disabled) => pageControl(key, (text) => make(text, target, disabled));
  return [
    control('first', 0, page === 0),
    control('previous', page - 1, page === 0),
    status,
    control('next', page + 1, page === pages - 1),
    control('last', pages - 1, page === pages - 1),
  ];
}
