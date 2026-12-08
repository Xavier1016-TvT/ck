import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import Table from './StickyTable';
import {
  createInboundFromMatch,
  createOutboundFromMatch,
  previewInboundMatch,
  previewOutboundMatch,
} from '../api/stock';
import {
  checkSimilarMaterial,
  createMaterial,
  fetchMaterials,
  suggestMaterialCode,
} from '../api/materials';
import { fetchCategories } from '../api/meta';
import { confirmMaterialUniqueness } from './SimilarMaterialAlert';
import { packOptionsForSubcategory } from '../constants/materialCodePack';
import { parseStockImportFile } from '../utils/parseStockImport';

const { Text } = Typography;

function statusTag(status) {
  if (status === 'auto' || status === 'resolved' || status === 'created') {
    return <Tag color="green">已匹配</Tag>;
  }
  if (status === 'multiple') return <Tag color="orange">多个候选</Tag>;
  if (status === 'not_found') return <Tag color="red">未找到</Tag>;
  return <Tag>{status || '-'}</Tag>;
}

/** 操作列：按编码/型号/规格搜索物料并手动对料（与 BOM 一致） */
export function MaterialSearchSelect({ value, label, onSelect, fetchOptions, placeholder = '手动搜索对料（编码/型号/规格）' }) {
  const [options, setOptions] = useState([]);
  const [fetching, setFetching] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  async function doSearch(keyword) {
    const q = String(keyword || '').trim();
    if (!q) {
      setOptions([]);
      return;
    }
    setFetching(true);
    try {
      const data = fetchOptions ? { list: await fetchOptions(q) } : await fetchMaterials({ q, pageSize: 40 });
      const list = data?.list || [];
      setOptions(
        list.map((m) => ({
          value: m.id,
          label: `${m.materialCode}｜${m.spec || '-'}｜${m.package || '-'}`,
          spec: m.spec,
          package: m.package,
          brand: m.brand,
          code: m.materialCode,
          material: m,
        }))
      );
    } catch {
      setOptions([]);
    } finally {
      setFetching(false);
    }
  }

  const mergedOptions =
    value && label && !options.some((o) => o.value === value)
      ? [{ value, label, code: String(label).split('｜')[0] }, ...options]
      : options;

  return (
    <Select
      showSearch
      allowClear
      filterOption={false}
      placeholder={placeholder}
      style={{ width: '100%' }}
      popupMatchSelectWidth={false}
      listHeight={360}
      optionLabelProp="code"
      value={value || undefined}
      options={mergedOptions}
      optionRender={(ori) => {
        const m = ori.data?.material;
        return (
          <div style={{ lineHeight: 1.35, whiteSpace: 'normal', padding: '2px 0', userSelect: 'text' }}>
            <div style={{ fontWeight: 600 }}>{m?.materialCode || ori.data?.code || ori.data?.label}</div>
            <div style={{ color: 'rgba(0,0,0,0.55)', fontSize: 12, wordBreak: 'break-all' }}>
              型号 {m?.spec || ori.data?.spec || '-'}
            </div>
            <div style={{ color: 'rgba(0,0,0,0.55)', fontSize: 12, wordBreak: 'break-all' }}>
              规格 {m?.package || ori.data?.package || '-'}
              {` · 品牌 ${m?.brand || ori.data?.brand || '-'}`}
            </div>
          </div>
        );
      }}
      styles={{ popup: { root: { minWidth: 480, maxWidth: 720 } } }}
      notFoundContent={fetching ? '搜索中…' : '输入关键字搜索物料库'}
      onSearch={(kw) => {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => doSearch(kw), 280);
      }}
      onChange={(id, opt) => {
        if (!id) return;
        const mat = opt?.material || { id, materialCode: String(opt?.label || '').split('｜')[0] };
        onSelect?.(mat);
      }}
    />
  );
}

/**
 * 出入库导入：解析 → 匹配编码 → 确认生成草稿单
 * 交互对齐 BOM：多候选下拉、搜索对料、创建新物料编码
 */
export default function StockImportMatchModal({
  open,
  mode = 'inbound',
  comparison,
  file,
  onCancel,
  onCreated,
}) {
  const [comparisonReselect, setComparisonReselect] = useState({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lines, setLines] = useState([]);
  const [summary, setSummary] = useState(null);
  const [categories, setCategories] = useState([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [createLineKey, setCreateLineKey] = useState(null);
  const [creating, setCreating] = useState(false);
  const [createForm] = Form.useForm();
  const isInbound = mode === 'inbound';

  const pendingCount = useMemo(
    () => lines.filter((l) => !l.selectedMaterialId).length,
    [lines]
  );

  const watchCreateCategory = Form.useWatch('category', createForm);
  const watchCreateSubcategory = Form.useWatch('subcategory', createForm);
  const createPackOptions = packOptionsForSubcategory(watchCreateSubcategory);

  const categoryOptions = useMemo(
    () => categories.map((c) => ({ value: c.code, label: c.label })),
    [categories]
  );
  const subcategoryOptions = useMemo(() => {
    const cat = categories.find((c) => c.code === watchCreateCategory);
    return (cat?.children || []).map((name) => ({ value: name, label: name }));
  }, [categories, watchCreateCategory]);

  useEffect(() => {
    if (!open) return undefined;
    fetchCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
    return undefined;
  }, [open]);

  useEffect(() => {
    if (!open || !file || comparison) return undefined;
    let cancelled = false;

    async function runMatch() {
      setLoading(true);
      setLines([]);
      setSummary(null);
      try {
        const items = await parseStockImportFile(file);
        if (cancelled) return;
        if (!items.length) {
          message.error(
            isInbound
              ? '未识别到有效行。表头用：型号、规格、数量、品牌、供应商、备注、送货单号。数量可写 6000 或 6,000pcs。'
              : '未识别到有效行。表头用：型号、规格、数量、品牌、备注、部门。数量可写 6000 或 6,000pcs。'
          );
          onCancel?.();
          return;
        }
        const preview = isInbound ? previewInboundMatch : previewOutboundMatch;
        const result = await preview({ items });
        if (cancelled) return;
        const mapped = (result.lines || []).map((line) => {
          const cands = line.candidates || [];
          const selected =
            cands.find((c) => c.id === line.selectedMaterialId) ||
            (line.status === 'auto' && cands[0] ? cands[0] : null);
          return {
            ...line,
            key: `${line.lineNo}-${line.bomSpec || ''}-${line.materialCodeIn || ''}-${line.quantity}`,
            uiStatus: line.status,
            selectedMaterialId: line.selectedMaterialId || selected?.id || null,
            selectedMaterialCode: line.selectedMaterialCode || selected?.materialCode || null,
            selectedSpec: selected?.spec || line.selectedSpec || null,
            selectedPackage: selected?.package || line.selectedPackage || null,
            selectedBrand: selected?.brand || line.brandIn || null,
            reselecting: false,
          };
        });
        setLines(mapped);
        setSummary(result.summary);
        message.success(`已匹配 ${mapped.length} 行`);
      } catch (e) {
        if (!cancelled) {
          message.error(e.message || '匹配失败');
          onCancel?.();
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    runMatch();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, file, isInbound]);

  function selectCandidate(lineKey, material) {
    setLines((prev) =>
      prev.map((l) =>
        l.key === lineKey
          ? {
              ...l,
              selectedMaterialId: material.id,
              selectedMaterialCode: material.materialCode,
              selectedSpec: material.spec || null,
              selectedPackage: material.package || null,
              selectedBrand: material.brand || l.brandIn || null,
              uiStatus: 'resolved',
              reselecting: false,
              matchReason:
                l.selectedMaterialId === material.id ? l.matchReason : '手动对料',
            }
          : l
      )
    );
  }

  function openCreateForLine(line) {
    setCreateLineKey(line.key);
    createForm.resetFields();
    createForm.setFieldsValue({
      materialName: 'IC',
      spec: line.bomSpec || '',
      brand: line.brandIn || line.bomBrand || '',
      package: line.bomPackage || 'TBD',
      category: 'semiconductor',
      subcategory: 'IC',
    });
    setCreateOpen(true);
  }

  async function onCreateMaterial() {
    const values = await createForm.validateFields();
    setCreating(true);
    try {
      let materialCode = values.materialCode;
      if (!materialCode) {
        if (packOptionsForSubcategory(values.subcategory) && !values.pack) {
          message.warning('请先选择包装（小盘/大盘/托盘）');
          return;
        }
        const sug = await suggestMaterialCode({
          category: values.category,
          subcategory: values.subcategory,
          pack: values.pack,
        });
        materialCode = sug.materialCode;
      }

      let forceConfirm = false;
      try {
        const check = await checkSimilarMaterial({ ...values, excludeId: undefined });
        const hasHit = (check.duplicates?.length || 0) + (check.similar?.length || 0) > 0;
        if (hasHit) {
          const choice = await confirmMaterialUniqueness({
            check,
            input: check.input || values,
          });
          if (choice.action === 'modify') return;
          if (choice.action === 'use') {
            const picked = choice.material;
            if (picked?.id) {
              selectCandidate(createLineKey, picked);
              setCreateOpen(false);
              return;
            }
          }
          forceConfirm = true;
        }
      } catch (checkErr) {
        console.warn('check-similar failed', checkErr);
      }

      const created = await createMaterial({
        ...values,
        materialName: values.subcategory,
        materialCode,
        forceConfirm,
      });
      setLines((prev) =>
        prev.map((l) =>
          l.key === createLineKey
            ? {
                ...l,
                selectedMaterialId: created.id,
                selectedMaterialCode: created.materialCode,
                selectedSpec: created.spec || values.spec || null,
                selectedPackage: created.package || values.package || null,
                selectedBrand: created.brand || values.brand || l.brandIn || null,
                uiStatus: 'created',
                reselecting: false,
                matchReason: '新建物料',
              }
            : l
        )
      );
      message.success(`已创建物料 ${created.materialCode}`);
      setCreateOpen(false);
    } catch (e) {
      message.error(e.message || '创建物料失败');
    } finally {
      setCreating(false);
    }
  }

  async function confirmCreate() {
    const unresolved = lines.filter((l) => !l.selectedMaterialId || !l.selectedMaterialCode);
    if (unresolved.length) {
      message.warning(`还有 ${unresolved.length} 行未选定物料（多个候选请选择，未找到请新建）`);
      return;
    }
    setSaving(true);
    try {
      const items = lines.map((l) => ({
        lineNo: l.lineNo,
        materialId: l.selectedMaterialId,
        materialCode: l.selectedMaterialCode,
        quantity: l.quantity,
        brand: l.brandIn || l.selectedBrand || l.bomBrand || null,
        supplierName: l.supplierName || null,
        expressNo: l.expressNo || null,
        department: l.department || null,
        locationRemark: l.locationRemark || null,
        remark: l.remark || null,
        bomSpec: l.bomSpec,
        bomBrand: l.bomBrand || l.brandIn,
        bomPackage: l.bomPackage,
        bomName: l.bomName,
        saveAlias: true,
      }));
      const create = isInbound ? createInboundFromMatch : createOutboundFromMatch;
      const result = await create({ items });
      message.success(
        `已生成${isInbound ? '入库' : '出库'}草稿 ${result.order?.orderNo || ''}（${result.imported} 行），请核对后确认`
      );
      onCreated?.(result.order);
    } catch (e) {
      message.error(e.message || '生成单据失败');
    } finally {
      setSaving(false);
    }
  }

  const columns = [
    { title: '行', dataIndex: 'lineNo', width: 48 },
    {
      title: '型号',
      width: 150,
      ellipsis: true,
      render: (_, r) => r.bomSpec || r.materialCodeIn || '-',
    },
    {
      title: '规格',
      dataIndex: 'bomPackage',
      width: 100,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '品牌',
      width: 90,
      ellipsis: true,
      render: (_, r) => r.brandIn || r.bomBrand || '-',
    },
    { title: '数量', dataIndex: 'quantity', width: 80 },
    ...(isInbound
      ? [
          {
            title: '供应商',
            dataIndex: 'supplierName',
            width: 110,
            ellipsis: true,
            render: (v) => v || '-',
          },
          {
            title: '送货单号',
            dataIndex: 'expressNo',
            width: 110,
            ellipsis: true,
            render: (v) => v || '-',
          },
        ]
      : [
          {
            title: '部门/对象',
            dataIndex: 'department',
            width: 110,
            ellipsis: true,
            render: (v) => v || '-',
          },
        ]),
    {
      title: '备注',
      dataIndex: 'remark',
      width: 100,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '状态',
      width: 96,
      render: (_, r) => statusTag(r.uiStatus || r.status),
    },
    {
      title: '匹配原因',
      dataIndex: 'matchReason',
      width: 120,
      ellipsis: true,
    },
    {
      title: '系统物料',
      width: 180,
      render: (_, r) => {
        const code = r.selectedMaterialCode;
        if (!code) return '-';
        const sub = [r.selectedBrand, r.selectedPackage].filter(Boolean).join(' · ');
        return (
          <Tooltip
            placement="topLeft"
            styles={{ root: { maxWidth: 420 } }}
            title={
              <div style={{ lineHeight: 1.5 }}>
                <div>编码：{code}</div>
                <div>型号：{r.selectedSpec || '-'}</div>
                <div>规格：{r.selectedPackage || '-'}</div>
                <div>品牌/属性：{r.selectedBrand || '-'}</div>
              </div>
            }
          >
            <div style={{ lineHeight: 1.35, cursor: 'help' }}>
              <div style={{ fontWeight: 600, wordBreak: 'break-all' }}>
                {code}
                {r.selectedSpec ? ` · ${r.selectedSpec}` : ''}
              </div>
              <Text type="secondary" style={{ fontSize: 12, wordBreak: 'break-all' }}>
                {sub || '（无品牌/规格）'}
              </Text>
            </div>
          </Tooltip>
        );
      },
    },
    {
      title: '操作',
      width: 240,
      fixed: 'right',
      render: (_, r) => {
        const selected = Boolean(r.selectedMaterialId);
        const cands = r.candidates || [];
        const showCandidates =
          (!selected || r.reselecting) &&
          (r.status === 'multiple' || cands.length > 0);

        if (selected && !r.reselecting) {
          return (
            <Button
              type="link"
              size="small"
              style={{ padding: 0 }}
              onClick={() =>
                setLines((prev) =>
                  prev.map((l) => (l.key === r.key ? { ...l, reselecting: true } : l))
                )
              }
            >
              改选
            </Button>
          );
        }

        return (
          <Space direction="vertical" size={4} style={{ width: '100%' }}>
            {showCandidates ? (
              <Select
                style={{ width: '100%' }}
                popupMatchSelectWidth={false}
                listHeight={320}
                placeholder="从候选中选择"
                optionLabelProp="code"
                value={
                  cands.some((c) => c.id === r.selectedMaterialId)
                    ? r.selectedMaterialId
                    : undefined
                }
                options={cands.map((c) => ({
                  value: c.id,
                  code: c.materialCode,
                  label: `${c.materialCode}｜${c.spec || '-'}｜${c.package || '-'}`,
                  spec: c.spec,
                  package: c.package,
                  brand: c.brand,
                  material: c,
                }))}
                optionRender={(ori) => (
                  <div style={{ lineHeight: 1.35, whiteSpace: 'normal', padding: '2px 0', userSelect: 'text' }}>
                    <div style={{ fontWeight: 600 }}>{ori.data?.code}</div>
                    <div style={{ color: 'rgba(0,0,0,0.55)', fontSize: 12, wordBreak: 'break-all' }}>
                      型号 {ori.data?.spec || '-'}
                    </div>
                    <div style={{ color: 'rgba(0,0,0,0.55)', fontSize: 12, wordBreak: 'break-all' }}>
                      规格 {ori.data?.package || '-'}
                      {' · '}
                      品牌 {ori.data?.brand || '-'}
                    </div>
                  </div>
                )}
                styles={{ popup: { root: { minWidth: 480, maxWidth: 720 } } }}
                onChange={(id) => {
                  const c = cands.find((x) => x.id === id);
                  if (c) selectCandidate(r.key, c);
                }}
              />
            ) : null}
            <MaterialSearchSelect
              value={r.selectedMaterialId}
              label={
                r.selectedMaterialCode
                  ? `${r.selectedMaterialCode}｜${r.selectedSpec || '-'}｜${r.selectedPackage || '-'}`
                  : undefined
              }
              placeholder="手动搜索对料（编码/型号/规格）"
              onSelect={(mat) => selectCandidate(r.key, mat)}
            />
            {!r.selectedMaterialId ? (
              <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openCreateForLine(r)}>
                创建新物料编码
              </Button>
            ) : null}
          </Space>
        );
      },
    },
  ];

  if (comparison) {
    const rows=comparison.rows.map(r=>({...r,key:r.source_row,lineNo:r.source_row,bomSpec:r.model,bomPackage:[r.specification,r.package].filter(Boolean).join(' | '),bomBrand:r.brand,quantity:r.demand}));
    const asMaterial=t=>({...t,materialCode:t.code,materialName:t.name||t.model,spec:t.specification||t.model,brand:t.brand});
    const clipped=text=><Tooltip title={String(text??'—')}><div style={{maxWidth:'100%',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{text??'—'}</div></Tooltip>;
    const info=(r,d)=>{const m=r[d],t=m.material||m.selection?.material;return t?<div style={{minWidth:0}}><strong>{clipped(t.code)}</strong>{clipped([t.name,t.model,t.specification,t.package,t.brand,t.unit].filter(Boolean).join(' | '))}<Text type="secondary">{d==='erp'?'公司可用':'参考净额'}：{d==='erp'?(r.companyAvailable??'—'):(r.referenceCurrent??r.selectedReferenceCurrent??'—')}</Text>{d==='external'&&r.referenceProjected!=null&&clipped('预计余额 '+r.referenceProjected+' · 缺口 '+r.referenceGap)}</div>:'—';};
    const choose=(r,d,id)=>{setComparisonReselect(v=>({...v,[d+r.source_row]:false}));comparison.onSelect(r,d,id);};
    const operation=(r,d)=>{const m=r[d],t=m.material||m.selection?.material,k=d+r.source_row;
      if(r.dnp)return null;
      if(t&&!comparisonReselect[k]&&m.targetId)return <Button type="link" size="small" onClick={()=>setComparisonReselect(v=>({...v,[k]:true}))}>{d==='erp'?'系统物料改选':'外协物料改选'}</Button>;
      return <Space direction="vertical" size={4} style={{width:'100%'}}><Text>{d==='erp'?'系统物料':'外协厂物料'}</Text>{!!m.candidates.length&&<Select aria-label={'第'+r.source_row+'行'+d+'候选'} style={{width:'100%',minWidth:0}} popupMatchSelectWidth={false} styles={{popup:{root:{width:520,maxWidth:'88vw'}}}} optionRender={option=><div style={{whiteSpace:'normal',overflowWrap:'anywhere'}}>{option.label}</div>} placeholder="从候选中选择" value={t?.id} options={m.candidates.map(c=>({value:c.id,label:[c.code,c.name,c.model,c.specification,c.package,c.brand,d==='erp'?'公司可用 '+(c.companyAvailable??'—'):'参考净额 '+(c.referenceCurrent??'—')].filter(Boolean).join(' | ')}))} onChange={id=>choose(r,d,id)}/>}<MaterialSearchSelect key={d+r.source_row} value={t?.id} label={t?.code} fetchOptions={q=>comparison.search(d,q).then(list=>list.map(asMaterial))} onSelect={t=>choose(r,d,t.id)}/><Button type="link" size="small" onClick={()=>choose(r,d,null)}>保留未匹配</Button></Space>;
    };
    const targets=['erp','external'],tag=m=>statusTag(['auto','remembered','manual'].includes(m.status)?m.status==='auto'?'auto':'resolved':m.status==='dnp'?'NC/DNP':m.status==='unmatched'?'not_found':m.status==='review'?'待改选确认':m.status);
    const comparisonColumns=[
      {title:'行',dataIndex:'lineNo',width:'3%'},
      {title:'型号',width:'9%',render:(_,r)=>clipped(r.bomSpec||r.materialCodeIn||'—')},
      {title:'规格',width:'9%',render:(_,r)=>clipped(r.bomPackage||'—')},
      {title:'数量',dataIndex:'quantity',width:'6%',ellipsis:true},
      {title:'状态',width:'9%',render:(_,r)=><>系统 {tag(r.erp)}<br/>外协 {tag(r.external)}</>},
      {title:'匹配原因',width:'12%',render:(_,r)=><>{clipped('系统：'+(r.erp.reason||'—'))}{clipped('外协：'+(r.external.reason||'—'))}</>},
      {title:'系统物料',width:'19%',render:(_,r)=>info(r,'erp')},
      {title:'外协厂物料',width:'21%',render:(_,r)=>info(r,'external')},
      {title:'操作',width:'12%',render:(_,r)=><Space direction="vertical" style={{width:'100%',minWidth:0}}>{targets.map(d=><div key={d} style={{width:'100%',minWidth:0}}>{operation(r,d)}</div>)}</Space>},
    ];
    return <Modal title="导入 BOM — 匹配结果确认" open={open} width="94vw" style={{top:24}} onCancel={onCancel} destroyOnHidden footer={<><Button onClick={onCancel}>返回</Button><Button type="primary" disabled={comparison.busy||!rows.some(r=>r.erp.targetId||r.external.targetId)} onClick={comparison.onConfirm}>确认对应关系（不扣库存）</Button></>}><Space wrap style={{marginBottom:12}}><Tag>合计 {rows.length} 行 · NC/DNP {rows.filter(r=>r.dnp).length}</Tag>{targets.map(d=>{const active=rows.filter(r=>!r.dnp),auto=active.filter(r=>['auto','remembered'].includes(r[d].status)).length,multiple=active.filter(r=>r[d].status==='multiple').length,missing=active.filter(r=>r[d].status==='unmatched').length;return <span key={d}>{d==='erp'?'系统':'外协'}：自动匹配 {auto} · 多个候选 {multiple} · 未找到 {missing}</span>;})}<Text type="secondary">无编码和未匹配行保留；确认订单只扣已对应的外协需求。对应关系不代表工程替代审批。</Text></Space><Table data-testid="subcontract-bom-match-table" tableLayout="fixed" rowKey="key" size="small" sticky={false} pagination={false} loading={comparison.busy} scroll={{y:'calc(100vh - 320px)'}} dataSource={rows} columns={comparisonColumns}/></Modal>;
  }
  return (
    <>
      <Modal
        title={isInbound ? '导入入库 — 匹配结果确认' : '导入出库 — 匹配结果确认'}
        open={open}
        onCancel={onCancel}
        width="94vw"
        style={{ top: 24 }}
        styles={{ body: { maxHeight: 'calc(100vh - 180px)', overflow: 'hidden' } }}
        destroyOnHidden
        footer={[
          <Button key="cancel" onClick={onCancel}>
            取消
          </Button>,
          <Button
            key="ok"
            type="primary"
            loading={saving}
            disabled={loading || !lines.length || pendingCount > 0}
            onClick={confirmCreate}
          >
            确认生成{isInbound ? '入库' : '出库'}草稿
            {pendingCount ? `（剩 ${pendingCount} 行待处理）` : ''}
          </Button>,
        ]}
      >
        {summary ? (
          <Space style={{ marginBottom: 12 }} wrap>
            <Tag>合计 {summary.total}</Tag>
            <Tag color="green">自动匹配 {summary.auto}</Tag>
            <Tag color="orange">多个候选 {summary.multiple}</Tag>
            <Tag color="red">未找到 {summary.notFound}</Tag>
            <Text type="secondary">
              按编码 / 型号+品牌 / 型号+规格 对料；可从候选选择、搜索物料库，或创建新编码。确认后生成草稿。
            </Text>
          </Space>
        ) : (
          <Text type="secondary">正在解析并匹配…</Text>
        )}
        <Table
          size="small"
          rowKey="key"
          loading={loading}
          sticky={false}
          scroll={{ y: 'calc(100vh - 320px)', x: isInbound ? 1560 : 1440 }}
          dataSource={lines}
          pagination={false}
          columns={columns}
        />
      </Modal>

      <Modal
        title="创建新物料编码"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={onCreateMaterial}
        confirmLoading={creating}
        destroyOnHidden
        width={560}
      >
        <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
          创建后自动绑定到当前导入行。编码自动补该前缀最小空号（IC 请先选托盘/小盘/大盘）。
        </Text>
        <Form form={createForm} layout="vertical">
          <Form.Item name="category" label="分类" rules={[{ required: true }]}>
            <Select
              options={categoryOptions}
              onChange={() => createForm.setFieldsValue({ subcategory: undefined, pack: undefined })}
            />
          </Form.Item>
          <Form.Item name="subcategory" label="子分类" rules={[{ required: true }]}>
            <Select
              options={subcategoryOptions}
              onChange={() => createForm.setFieldValue('pack', undefined)}
            />
          </Form.Item>
          {createPackOptions ? (
            <Form.Item
              name="pack"
              label="包装"
              extra="电感/二极管/MOS/IC 编码带小盘-X、大盘-D、托盘-T"
            >
              <Select options={createPackOptions} placeholder="请选择包装后再自动生成编码" />
            </Form.Item>
          ) : null}
          <Form.Item name="brand" label="属性">
            <Input placeholder="可选，不参与编码" />
          </Form.Item>
          <Form.Item name="materialName" label="名称" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="spec" label="型号" rules={[{ required: true }]}>
            <Input placeholder="对应导入表「型号」" />
          </Form.Item>
          <Form.Item name="package" label="规格封装" rules={[{ required: true }]}>
            <Input placeholder="对应导入表「规格」" />
          </Form.Item>
          <Form.Item name="materialCode" label="编码（可空，空则自动生成）">
            <Input placeholder="留空则自动补最小空号" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
