import { PRINT_TEMPLATES } from '../constants/printTemplates';

const STORAGE_KEY = 'prep_print_templates_v1';

function cloneTemplate(kind) {
  const base = PRINT_TEMPLATES[kind];
  return {
    id: base.id,
    title: base.title,
    page: base.page,
    fields: base.fields.map((f) => ({ ...f })),
  };
}

function mergeSaved(kind, savedFields) {
  const fresh = cloneTemplate(kind);
  if (!Array.isArray(savedFields) || !savedFields.length) return fresh;
  const catalog = Object.fromEntries(fresh.fields.map((f) => [f.key, f]));
  const seen = new Set();
  const ordered = [];
  for (const item of savedFields) {
    const def = catalog[item.key];
    if (!def || seen.has(item.key)) continue;
    seen.add(item.key);
    ordered.push({ ...def, visible: item.visible !== false });
  }
  for (const f of fresh.fields) {
    if (!seen.has(f.key)) ordered.push(f);
  }
  return { ...fresh, fields: ordered };
}

function readAll() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

export function loadPrintTemplate(kind) {
  const all = readAll();
  return mergeSaved(kind, all[kind]?.fields);
}

export function savePrintTemplate(kind, fields) {
  const all = readAll();
  all[kind] = {
    fields: (fields || []).map((f) => ({ key: f.key, visible: !!f.visible })),
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}
