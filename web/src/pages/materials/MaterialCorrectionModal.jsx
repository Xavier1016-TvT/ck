import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Descriptions, Form, Input, Modal, Select, Space, Typography, message } from 'antd';
import { request } from '../../api/client';
import { useDraftGuard } from '../../workspace/WorkspaceContext';

const linkLabels = { inbound_items: '入库明细', outbound_items: '出库明细', adjust_items: '盘点明细', stock_transactions: '库存流水', purchase_items: '采购明细', purchase_receipt_items: '到货明细', purchase_request_items: '采购需求', kit_items: '套料明细', bom_items: 'BOM明细', work_order_bom_snapshot: '生产BOM快照', work_order_prep_items: '备料明细', work_order_factory_send_items: '送厂明细' };
export default function MaterialCorrectionModal({ open, visible = true, materialId, onClose, onSaved }) {
  const [form] = Form.useForm();
  const [context, setContext] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ack, setAck] = useState(false);
  const category = Form.useWatch('category', form);
  const subcategory = Form.useWatch('subcategory', form);
  const markSaved = useDraftGuard({ form, ready: open && !!context?.available, enabled: open, resetKey: `${materialId}:${open}` });
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setContext(null); setPreview(null); setAck(false); form.resetFields();
    request(`/api/materials/${materialId}/correction`).then((data) => {
      if (cancelled) return;
      setContext(data);
      if (data.available) form.setFieldsValue({ category: data.material.category, subcategory: data.material.subcategory, pack: data.pack, materialCode: data.material.material_code, reason: '' });
    }).catch((e) => message.error(e.message));
    return () => { cancelled = true; };
  }, [open, materialId, form]);
  const packOptions = context?.packaging?.[`${category}:${subcategory}`];
  const payload = () => ({ ...form.getFieldsValue(), revision: context.material.correction_revision });
  async function review(suggest = false) {
    setBusy(true);
    try {
      const body = payload();
      if (suggest) body.materialCode = '';
      const next = await request(`/api/materials/${materialId}/correction-preview`, { method: 'POST', body: JSON.stringify(body) });
      form.setFieldValue('materialCode', next.after.material_code);
      setPreview(next); setAck(false);
    } catch (e) { message.error(e.message); } finally { setBusy(false); }
  }
  async function confirm() {
    try {
      await form.validateFields();
      setBusy(true);
      await request(`/api/materials/${materialId}/correction`, { method: 'POST', body: JSON.stringify({ ...payload(), token: preview.token, acknowledgeSimilar: ack }) });
      markSaved(); message.success('分类/编码已纠正，历史编码已保留'); onSaved(); onClose();
    } catch (e) { if (e.message) message.error(e.message); } finally { setBusy(false); }
  }
  function close() {
    if (busy) return;
    if (form.isFieldsTouched()) Modal.confirm({ title: '放弃尚未提交的纠正？', onOk: () => { markSaved(); onClose(); } });
    else onClose();
  }
  const categoryLabel = (code) => context?.categories?.find((c) => c.code === code)?.label || code;
  const packLabel = (code) => ({ X: '小盘', D: '大盘', T: '托盘' }[code] || '不适用');
  return <Modal title="分类/编码纠正" open={open && visible} onCancel={close} footer={null} width={760} maskClosable={false}>
    {!context ? <Typography.Text>正在读取物料及历史关联…</Typography.Text> : !context.available
      ? <Alert type="warning" showIcon message="此功能尚未升级，请先按独立升级说明操作；正式启动不会自动迁移。" />
      : <>
        <Descriptions size="small" column={2} items={[
          { key: 'code', label: '当前编码', children: context.material.material_code },
          { key: 'id', label: '内部ID（保持不变）', children: context.material.id },
          { key: 'spec', label: '型号 / 封装', children: `${context.material.spec || '—'} / ${context.material.package || '—'}` },
          { key: 'stock', label: '当前库存（不变）', children: context.quantity },
        ]} />
        <Typography.Paragraph type="secondary">{Object.entries(context.links).filter(([, n]) => n).map(([key, n]) => `${linkLabels[key] || key} ${n}条`).join(' · ') || '暂无历史业务关联'}</Typography.Paragraph>
        <Alert type="info" showIcon message="只纠正分类与编码，不调整库存。历史单据保留旧编码，并标注当前编码。管装暂不支持。" />
        <Form form={form} layout="vertical" style={{ marginTop: 16 }} onValuesChange={() => { setPreview(null); setAck(false); }}>
          <Space align="start" wrap>
            <Form.Item name="category" label="大分类" rules={[{ required: true }]}><Select style={{ width: 190 }} options={context.categories.map((c) => ({ value: c.code, label: c.label }))} onChange={() => { form.setFieldsValue({ subcategory: null, pack: null, materialCode: '' }); }} /></Form.Item>
            <Form.Item name="subcategory" label="小分类" rules={[{ required: true }]}><Select style={{ width: 190 }} options={(context.categories.find((c) => c.code === category)?.children || []).map((value) => ({ value, label: value }))} onChange={() => form.setFieldsValue({ pack: null, materialCode: '' })} /></Form.Item>
            {packOptions && <Form.Item name="pack" label="包装形式" rules={[{ required: true }]}><Select style={{ width: 150 }} options={packOptions} onChange={() => form.setFieldValue('materialCode', '')} /></Form.Item>}
          </Space>
          <Form.Item name="materialCode" label="目标编码" rules={[{ required: true }]}><Input placeholder="按当前规则生成，也可输入符合规则的编码" /></Form.Item>
          <Button onClick={() => review(true)} loading={busy}>建议未使用编码</Button>
          <Form.Item name="reason" label="纠正原因" rules={[{ required: true, whitespace: true, message: '必须填写纠正原因' }]}><Input.TextArea rows={2} /></Form.Item>
        </Form>
        {preview && <>
          <Typography.Paragraph strong>{preview.before.material_code} → {preview.after.material_code}</Typography.Paragraph>
          <Typography.Paragraph>{categoryLabel(preview.before.category)} / {preview.before.subcategory} / {packLabel(preview.packBefore)} → {categoryLabel(preview.after.category)} / {preview.after.subcategory} / {packLabel(preview.packAfter)}</Typography.Paragraph>
          {!!preview.similar.length && <Alert type="warning" message={`疑似重复：${preview.similar.map((m) => `${m.material_code} ${m.spec}`).join('；')}`} description={<Checkbox checked={ack} onChange={(e) => setAck(e.target.checked)}>已核查，仍需纠正本物料，不合并</Checkbox>} />}
        </>}
        <Space style={{ marginTop: 12 }}><Button onClick={() => review()} loading={busy}>核对纠正预览</Button><Button type="primary" onClick={confirm} loading={busy} disabled={!preview || (!!preview.similar.length && !ack)}>确认纠正</Button></Space>
        <Typography.Paragraph style={{ marginTop: 16 }}>已保留编码：{context.codes.map((r) => r.code).join('、')}</Typography.Paragraph>
        {context.history.map((r) => <Typography.Paragraph key={r.id} type="secondary">{r.created_at} · {r.operator_name || r.operator_id} · {JSON.parse(r.before_json).material_code} → {JSON.parse(r.after_json).material_code} · {r.reason}</Typography.Paragraph>)}
      </>}
  </Modal>;
}
