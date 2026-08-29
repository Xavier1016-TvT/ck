import { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Modal, Space, Typography, message } from 'antd';
import { useParams, useSearchParams } from 'react-router-dom';
import { fetchPrepList, markPrepListPrinted } from '../../api/workOrders';
import { PRINT_TEMPLATES, cellValue, isNumberField, isPrintKind } from '../../constants/printTemplates';
import { loadPrintTemplate, savePrintTemplate } from '../../utils/printTemplateStore';

const { Text } = Typography;

function todayText() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10);
}

function visibleFields(fields) {
  return (fields || []).filter((f) => f.visible);
}

function sumField(items, key) {
  return (items || []).reduce((s, r) => s + (Number(r[key]) || 0), 0);
}

function demandFulfilled(r) {
  const remaining = Number(r.remainingQty);
  if (Number.isFinite(remaining)) return remaining <= 1e-9;
  return (Number(r.issuedQty) || 0) + 1e-9 >= (Number(r.bomQty) || 0);
}

export default function PrepListPrintPage() {
  const { id } = useParams();
  const [search] = useSearchParams();
  const kind = isPrintKind(search.get('kind')) ? search.get('kind') : 'prep';
  const [data, setData] = useState(null);
  const [fields, setFields] = useState(() => loadPrintTemplate(kind).fields);
  const [configOpen, setConfigOpen] = useState(false);
  const [draftFields, setDraftFields] = useState([]);

  useEffect(() => {
    setFields(loadPrintTemplate(kind).fields);
  }, [kind]);

  useEffect(() => {
    (async () => {
      try {
        const list = await fetchPrepList(id);
        setData(list);
        try {
          await markPrepListPrinted(id);
        } catch {
          /* 只读账号仍可打印 */
        }
      } catch (e) {
        message.error(e.message || '加载失败');
      }
    })();
  }, [id]);

  const meta = PRINT_TEMPLATES[kind];
  const cols = useMemo(() => visibleFields(fields), [fields]);
  const replenish = (data?.sendCount || 0) > 0 || data?.nextIssueKind === 'replenish';
  const items = useMemo(() => {
    const all = data?.items || [];
    return replenish ? all.filter((r) => !demandFulfilled(r)) : all;
  }, [data, replenish]);
  const wo = data?.workOrder || {};

  function openConfig() {
    setDraftFields(fields.map((f) => ({ ...f })));
    setConfigOpen(true);
  }

  function moveDraft(index, dir) {
    setDraftFields((prev) => {
      const next = [...prev];
      const j = index + dir;
      if (j < 0 || j >= next.length) return prev;
      const tmp = next[index];
      next[index] = next[j];
      next[j] = tmp;
      return next;
    });
  }

  function saveConfig() {
    savePrintTemplate(kind, draftFields);
    setFields(draftFields.map((f) => ({ ...f })));
    setConfigOpen(false);
    message.success('已保存模板');
  }

  if (!data) return null;

  const title =
    kind === 'factory'
      ? '物料送厂清单'
      : `${wo.orderNo || ''} 配料表`.trim();
  const dateText = data.printedAt ? String(data.printedAt).slice(0, 10) : todayText();
  const numberCols = cols.filter((f) => isNumberField(f));

  return (
    <div className="prep-print">
      <style>{`
        @page { size: A4 ${meta.page === 'portrait' ? 'portrait' : 'landscape'}; margin: 10mm; }
        body { background: #fff; }
        .prep-print { font-family: "Microsoft YaHei", SimSun, sans-serif; color: #000; padding: 8px 12px; }
        .prep-print-actions { margin-bottom: 12px; }
        .prep-print h1 { font-size: 18px; margin: 0 0 8px; text-align: center; }
        .prep-meta { display: flex; flex-wrap: wrap; gap: 8px 24px; font-size: 13px; margin-bottom: 8px; }
        .prep-table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .prep-table th, .prep-table td { border: 1px solid #000; padding: 4px 6px; }
        .prep-table th { background: #f5f5f5; font-weight: 600; }
        .prep-foot { margin-top: 16px; font-size: 12px; display: flex; justify-content: space-between; gap: 16px; }
        @media print {
          .prep-print-actions { display: none !important; }
          .prep-print { padding: 0; }
        }
      `}</style>
      <div className="prep-print-actions">
        <Space>
          <Button type="primary" onClick={() => window.print()}>
            打印
          </Button>
          <Button onClick={openConfig}>调整字段</Button>
        </Space>
      </div>
      <h1>{title}</h1>
      <div className="prep-meta">
        <span>生产单：{wo.orderNo || '-'}</span>
        <span>产品：{wo.productName || wo.productCode || '-'}</span>
        {kind === 'factory' ? <span>外协厂：{wo.smtFactory || '-'}</span> : null}
        {kind === 'factory' ? <span>订单数量：{wo.planQty ?? '-'}</span> : null}
        {kind === 'prep' ? <span>生产数量：{wo.planQty ?? '-'}</span> : null}
        {kind === 'prep' && wo.smtFactory ? <span>外协厂：{wo.smtFactory}</span> : null}
        <span>日期：{dateText}</span>
        {kind === 'factory' && data.expressNo ? <span>快递单号：{data.expressNo}</span> : null}
      </div>
      <table className="prep-table">
        <thead>
          <tr>
            {cols.map((f) => (
              <th key={f.key}>{f.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((r, i) => (
            <tr key={r.id || i}>
              {cols.map((f) => (
                <td key={f.key}>{cellValue(f, r, i)}</td>
              ))}
            </tr>
          ))}
          {kind === 'factory' && numberCols.length ? (
            <tr>
              {cols.map((f, i) => (
                <td key={f.key}>
                  {i === 0 ? '合计' : isNumberField(f) ? sumField(items, f.key) : ''}
                </td>
              ))}
            </tr>
          ) : null}
        </tbody>
      </table>
      <div className="prep-foot">
        {kind === 'prep' ? (
          <>
            <Text>仓库对料人：____________</Text>
            <Text>复核：____________</Text>
          </>
        ) : (
          <>
            <Text>发料人：____________</Text>
            <Text>外协厂签收：____________</Text>
          </>
        )}
      </div>

      <Modal
        title={`调整${meta.title}字段`}
        open={configOpen}
        onCancel={() => setConfigOpen(false)}
        onOk={saveConfig}
        okText="保存模板"
        destroyOnHidden
      >
        <Text type="secondary">勾选要打印的列，用上移/下移改顺序。只影响这一种模板。</Text>
        <div style={{ marginTop: 12 }}>
          {draftFields.map((f, index) => (
            <div
              key={f.key}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '4px 0',
                borderBottom: '1px solid #f0f0f0',
              }}
            >
              <Checkbox
                checked={!!f.visible}
                onChange={(e) =>
                  setDraftFields((prev) =>
                    prev.map((x) => (x.key === f.key ? { ...x, visible: e.target.checked } : x))
                  )
                }
              >
                {f.label}
              </Checkbox>
              <span style={{ flex: 1 }} />
              <Button size="small" disabled={index === 0} onClick={() => moveDraft(index, -1)}>
                上移
              </Button>
              <Button
                size="small"
                disabled={index === draftFields.length - 1}
                onClick={() => moveDraft(index, 1)}
              >
                下移
              </Button>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
