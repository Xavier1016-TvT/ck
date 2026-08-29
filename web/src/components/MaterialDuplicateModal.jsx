import { Modal, Button, Space, Typography, Table } from 'antd';

const { Paragraph, Text } = Typography;

/**
 * 编码已存在（唯一 ID 冲突）
 * @returns {Promise<{ action: 'use'|'modify', material?: object }>}
 */
export function openCodeExistsModal({ code, material, input = {} }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const instance = Modal.confirm({
      title: '编码已存在',
      width: 640,
      icon: null,
      closable: true,
      maskClosable: false,
      content: (
        <div>
          <Paragraph type="danger" style={{ marginBottom: 8 }}>
            编码 <Text code>{code}</Text> 已被占用，编码是唯一 ID，不能重复新增。
          </Paragraph>
          <Paragraph type="secondary" style={{ marginBottom: 4 }}>
            当前录入：型号 {input.spec || '-'}　属性 {input.brand || '-'}　规格 {input.package || '-'}　子分类{' '}
            {input.subcategory || input.materialName || '-'}
          </Paragraph>
          <Paragraph style={{ marginBottom: 0 }}>
            已有档案：编码 <Text strong>{material?.materialCode || code}</Text>　子分类{' '}
            {material?.subcategory || material?.materialName || '-'}　型号 {material?.spec || '-'}　属性{' '}
            {material?.brand || '-'}　规格 {material?.package || '-'}
          </Paragraph>
        </div>
      ),
      footer: () => (
        <Space style={{ width: '100%', justifyContent: 'flex-end' }}>
          <Button
            onClick={() => {
              instance.destroy();
              finish({ action: 'modify' });
            }}
          >
            返回修改
          </Button>
          <Button
            type="primary"
            onClick={() => {
              instance.destroy();
              finish({ action: 'use', material: material || null });
            }}
          >
            查看已有物料
          </Button>
        </Space>
      ),
      onCancel: () => finish({ action: 'modify' }),
    });
  });
}

/**
 * 保存前重复/相似检测弹窗
 * @param {'create'|'update'} [intent]
 * @returns {Promise<{ action: 'use'|'modify'|'continue', material?: object }>}
 */
export function openMaterialDuplicateModal({
  matchLevel,
  duplicates = [],
  similar = [],
  input = {},
  intent = 'create',
}) {
  const hits = [...(duplicates || []), ...(similar || [])];
  const isStrong = matchLevel === 'strong' || (duplicates && duplicates.length > 0);
  const isUpdate = intent === 'update';
  let selectedKey = hits[0]?.id;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const instance = Modal.confirm({
      title: isStrong ? '强重复提醒：型号+属性+规格一致' : '发现相似物料',
      width: 720,
      icon: null,
      closable: true,
      maskClosable: false,
      content: (
        <div>
          <Paragraph type={isStrong ? 'danger' : 'warning'} style={{ marginBottom: 8 }}>
            {isStrong
              ? isUpdate
                ? '保存后的内容与另一条档案在「型号 + 属性 + 规格」上完全一致。若只是改属性区分，请确认两边属性已不同；确认无误可仍然保存。'
                : '当前录入与已有档案在「型号 + 属性 + 规格」上完全一致，建议使用已有编码。'
              : isUpdate
                ? '型号与已有档案相同或相近。改属性来区分是允许的，核对后可仍然保存。'
                : '当前录入的型号与已有档案相近，请核对后选择。'}
          </Paragraph>
          <Paragraph type="secondary" style={{ marginBottom: 8 }}>
            当前{isUpdate ? '保存' : '新增'}：型号 {input.spec || '-'}　属性 {input.brand || '-'}　规格{' '}
            {input.package || '-'}　子分类 {input.subcategory || input.materialName || '-'}
            {input.remark ? `　备注 ${input.remark}` : ''}
          </Paragraph>
          <Table
            size="small"
            rowKey="id"
            pagination={false}
            sticky={false}
            scroll={{ y: 240 }}
            dataSource={hits}
            rowSelection={{
              type: 'radio',
              defaultSelectedRowKeys: hits[0] ? [hits[0].id] : [],
              onChange: (keys) => {
                selectedKey = keys[0];
              },
            }}
            columns={[
              { title: '已有编码', dataIndex: 'materialCode', width: 110 },
              {
                title: '子分类',
                dataIndex: 'subcategory',
                width: 100,
                ellipsis: true,
                render: (v, r) => v || r.materialName || '-',
              },
              { title: '型号', dataIndex: 'spec', width: 140, ellipsis: true },
              { title: '属性', dataIndex: 'brand', width: 90, ellipsis: true, render: (v) => v || '-' },
              { title: '规格', dataIndex: 'package', width: 100, ellipsis: true, render: (v) => v || '-' },
              { title: '原因', dataIndex: 'matchReason', width: 140, ellipsis: true },
            ]}
          />
        </div>
      ),
      footer: () => (
        <Space style={{ width: '100%', justifyContent: 'flex-end' }}>
          <Button
            onClick={() => {
              instance.destroy();
              finish({ action: 'modify' });
            }}
          >
            返回修改
          </Button>
          {!isUpdate ? (
            <Button
              type="primary"
              ghost
              disabled={!hits.length}
              onClick={() => {
                const picked = hits.find((h) => h.id === selectedKey) || hits[0];
                instance.destroy();
                finish({ action: 'use', material: picked || null });
              }}
            >
              查看已有物料
            </Button>
          ) : null}
          <Button
            type="primary"
            onClick={() => {
              instance.destroy();
              finish({ action: 'continue' });
            }}
          >
            {isUpdate ? '仍然保存' : '仍然新增'}
          </Button>
        </Space>
      ),
      onCancel: () => finish({ action: 'modify' }),
    });
  });
}
