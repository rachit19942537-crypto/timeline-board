// Match the analysis bucket against original register values, including spelling/case variants.
export function customerFilter(rows, ranked, index) {
  const customer = ranked[index];
  const normalize = (value) =>
    String(value ?? '')
      .trim()
      .toLowerCase();
  const unknown =
    index === ranked.length - 1 &&
    customer.label === 'ไม่ระบุหน่วยงาน' &&
    rows.some((r) => !normalize(r.dept));
  const other = index >= 10 && customer.label === 'อื่น ๆ' && !unknown;
  const leaders = new Set(ranked.slice(0, 10).map((r) => normalize(r.label)));
  const agencies = [
    ...new Set(
      rows
        .filter((r) => {
          const key = normalize(r.dept);
          if (unknown) return !key;
          if (other) return key && !leaders.has(key);
          return key === normalize(customer.label);
        })
        .map((r) => String(r.dept ?? '')),
    ),
  ];
  return { label: (unknown || other ? '' : index + 1 + '. ') + customer.label, agencies };
}
