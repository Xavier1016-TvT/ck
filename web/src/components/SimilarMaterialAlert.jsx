import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Modal, Typography, message } from 'antd';
import { lookupMaterialConfusion } from '../api/materials';
import { openMaterialDuplicateModal } from './MaterialDuplicateModal';

const { Text, Paragraph } = Typography;

const MAX_SIMILAR = 5;

function displayMaterial(m = {}) {
  return {
    id: m.id || m.materialId || null,
    materialCode: m.materialCode || m.code || '',
    materialName: m.materialName || m.subcategory || '',
    spec: m.spec || '',
    brand: m.brand || m.manufacturer || '',
    package: m.package || '',
  };
}

export function diffSegments(value, against) {
  const left = String(value || '');
  const right = String(against || '');
  if (!left) return [{ text: '-', diff: false }];
  if (!right || left === right) return [{ text: left, diff: false }];
  let i = 0;
  const min = Math.min(left.length, right.length);
  while (i < min && left[i] === right[i]) i += 1;
  let j = 0;
  while (j < min - i && left[left.length - 1 - j] === right[right.length - 1 - j]) j += 1;
  const midEnd = left.length - j;
  return [
    { text: left.slice(0, i), diff: false },
    { text: left.slice(i, midEnd), diff: true },
    { text: left.slice(midEnd), diff: false },
  ].filter((p) => p.text);
}

export function HighlightText({ value, against }) {
  const segs = diffSegments(value, against);
  return (
    <span style={{ wordBreak: 'break-all' }}>
      {segs.map((s, idx) => (
        <span
          key={idx}
          style={
            s.diff
              ? {
                  background: '#ffe58f',
                  fontWeight: 700,
                  padding: '0 1px',
                  borderRadius: 2,
                }
              : undefined
          }
        >
          {s.text}
        </span>
      ))}
    </span>
  );
}

function FieldLine({ label, children }) {
  return (
    <div style={{ display: 'flex', gap: 8, fontSize: 13, lineHeight: 1.55, minWidth: 0 }}>
      <Text type="secondary" style={{ flex: '0 0 42px' }}>
        {label}
      </Text>
      <div style={{ minWidth: 0, flex: 1 }}>{children || '-'}</div>
    </div>
  );
}

function CurrentCard({ current }) {
  return (
    <div
      style={{
        padding: '8px 10px',
        background: '#f6ffed',
        border: '1px solid #b7eb8f',
        borderRadius: 6,
        marginBottom: 8,
      }}
    >
      <Text strong style={{ fontSize: 12, color: '#389e0d' }}>
        当前物料
      </Text>
      <FieldLine label="编码">{current.materialCode || '-'}</FieldLine>
      <FieldLine label="名称">{current.materialName || '-'}</FieldLine>
      <FieldLine label="型号">{current.spec || '-'}</FieldLine>
      <FieldLine label="品牌">{current.brand || '-'}</FieldLine>
      <FieldLine label="规格">{current.package || '-'}</FieldLine>
    </div>
  );
}

function SimilarRow({ hit, current }) {
  return (
    <div
      style={{
        padding: '8px 10px',
        background: '#fffbe6',
        border: '1px solid #ffe58f',
        borderRadius: 6,
        marginBottom: 6,
      }}
    >
      <FieldLine label="编码">
        <HighlightText value={hit.materialCode} against={current.materialCode} />
      </FieldLine>
      <FieldLine label="名称">
        <HighlightText
          value={hit.materialName || hit.subcategory}
          against={current.materialName}
        />
      </FieldLine>
      <FieldLine label="型号">
        <HighlightText value={hit.spec} against={current.spec} />
      </FieldLine>
      <FieldLine label="品牌">
        <HighlightText value={hit.brand} against={current.brand} />
      </FieldLine>
      <FieldLine label="规格">
        <HighlightText value={hit.package} against={current.package} />
      </FieldLine>
      {hit.matchReason ? (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {hit.matchReason}
        </Text>
      ) : null}
    </div>
  );
}

function GroupBody({ group, index, total }) {
  const similar = group.similar || [];
  const current = displayMaterial(group.current);
  return (
    <div style={{ marginBottom: total > 1 ? 16 : 0 }}>
      {total > 1 ? (
        <Text strong style={{ display: 'block', marginBottom: 6 }}>
          第 {index + 1} 项
        </Text>
      ) : null}
      <CurrentCard current={current} />
      <Paragraph style={{ margin: '4px 0 8px' }}>可能容易混淆：</Paragraph>
      {similar.map((hit) => (
        <SimilarRow key={hit.id} hit={hit} current={current} />
      ))}
    </div>
  );
}

function SimilarMaterialAlertHost({ groups, resolve }) {
  const [open, setOpen] = useState(true);

  function finish(ok) {
    setOpen(false);
    resolve(ok);
  }

  return (
    <Modal
      title="易混淆物料提醒"
      open={open}
      width={560}
      destroyOnHidden
      mask={{ closable: false }}
      onCancel={() => finish(false)}
      footer={[
        <Button key="back" onClick={() => finish(false)}>
          返回修改
        </Button>,
        <Button key="ok" type="primary" onClick={() => finish(true)}>
          确认使用当前物料
        </Button>,
      ]}
    >
      <Paragraph style={{ marginBottom: 12 }}>请核对当前物料是否正确</Paragraph>
      <div style={{ maxHeight: 420, overflowY: 'auto', paddingRight: 4 }}>
        {(groups || []).map((g, idx) => (
          <GroupBody key={g.current?.id || g.current?.materialCode || idx} group={g} index={idx} total={groups.length} />
        ))}
      </div>
    </Modal>
  );
}

function mountAlert(groups) {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(Boolean(ok));
      setTimeout(() => {
        root.unmount();
        host.remove();
      }, 0);
    };
    root.render(<SimilarMaterialAlertHost groups={groups} resolve={finish} />);
  });
}

/**
 * 弹出相似物料提醒。无 groups 时不会调用。
 * @returns {Promise<boolean>} true=确认使用当前物料，false=返回修改
 */
export function openSimilarMaterialAlert({ current, similar = [], groups } = {}) {
  const list =
    groups && groups.length
      ? groups
      : [{ current: displayMaterial(current), similar: (similar || []).slice(0, MAX_SIMILAR) }];
  const nonempty = list.filter((g) => (g.similar || []).length > 0);
  if (!nonempty.length) return Promise.resolve(true);
  return mountAlert(nonempty);
}

async function collectConfirmedGroups(items) {
  const unique = [];
  const seen = new Set();
  for (const it of items || []) {
    const id = Number(it.materialId);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(it);
  }
  if (!unique.length) return [];
  try {
    const data = await lookupMaterialConfusion(unique.map((it) => it.materialId));
    const byId = new Map();
    for (const g of data.groups || []) {
      byId.set(Number(g.current?.id), g);
    }
    return unique
      .map((it) => {
        const g = byId.get(Number(it.materialId));
        if (!g?.similar?.length) return null;
        return {
          current: {
            ...displayMaterial(it),
            ...displayMaterial(g.current),
            id: Number(it.materialId),
          },
          similar: g.similar,
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * 入库 / 出库 / 盘点：只对已人工确认的易混淆关系弹窗。
 * @returns {Promise<boolean>}
 */
export async function openStockSimilarAlert({ items = [] } = {}) {
  if (!items.length) return true;
  const hide = message.loading('正在核对易混淆物料…', 0);
  let groups = [];
  try {
    groups = await collectConfirmedGroups(items);
  } finally {
    hide();
  }
  if (!groups.length) return true;
  return openSimilarMaterialAlert({ groups });
}

/** 兼容旧调用名 */
export function openStockVerifyConfirm(opts = {}) {
  return openStockSimilarAlert(opts);
}

/**
 * 物料新增/编辑：强重复仍走原「重复」弹窗；仅相似则走防错提醒。
 * @returns {Promise<{ action: 'use'|'modify'|'continue', material?: object }>}
 */
export async function confirmMaterialUniqueness({ check, input = {}, intent = 'create' } = {}) {
  if (!check) return { action: 'continue' };
  if (check.duplicates?.length) {
    return openMaterialDuplicateModal({
      matchLevel: 'strong',
      duplicates: check.duplicates,
      similar: check.similar || [],
      input: check.input || input,
      intent,
    });
  }
  const similar = (check.similar || []).slice(0, MAX_SIMILAR);
  if (!similar.length) return { action: 'continue' };
  const ok = await openSimilarMaterialAlert({
    current: { ...input, ...(check.input || {}) },
    similar,
  });
  return ok ? { action: 'continue' } : { action: 'modify' };
}

export default SimilarMaterialAlertHost;
