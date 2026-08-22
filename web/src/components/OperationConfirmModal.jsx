import { Modal, Button, Space, Typography } from 'antd';

const { Paragraph, Text } = Typography;

/**
 * 三选一：确认继续 / 返回修改 / 暂存
 * @returns {Promise<'confirm'|'edit'|'draft'>}
 */
export function openReceiptQtyChoice({ title, content, confirmText = '确认入库' }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => {
      if (settled) return;
      settled = true;
      resolve(v);
    };
    const instance = Modal.confirm({
      title: `⚠️ ${title}`,
      width: 540,
      icon: null,
      closable: true,
      maskClosable: false,
      content,
      footer: () => (
        <Space style={{ width: '100%', justifyContent: 'flex-end' }} wrap>
          <Button
            onClick={() => {
              instance.destroy();
              finish('edit');
            }}
          >
            修改数量
          </Button>
          <Button
            onClick={() => {
              instance.destroy();
              finish('draft');
            }}
          >
            暂存
          </Button>
          <Button
            type="primary"
            onClick={() => {
              instance.destroy();
              finish('confirm');
            }}
          >
            {confirmText}
          </Button>
        </Space>
      ),
      onCancel: () => finish('edit'),
    });
  });
}

export function openOverReceiptInboundConfirm({
  materialCode,
  orderedQty,
  receiptQty,
  overQty,
}) {
  return openReceiptQtyChoice({
    title: `到货超采购数量 ${overQty}`,
    confirmText: `确认按 ${receiptQty} 入库`,
    content: (
      <div>
        <Paragraph style={{ marginBottom: 8 }}>
          采购 <Text strong>{materialCode}</Text> × {orderedQty}
        </Paragraph>
        <Paragraph style={{ marginBottom: 4 }}>本次核对入库：{receiptQty}</Paragraph>
        <Paragraph type="warning" style={{ marginBottom: 8 }}>
          超出采购数量 {overQty}
        </Paragraph>
        <Paragraph type="secondary" style={{ marginBottom: 0 }}>
          采购数量仅供参考，以实收为准。是否确认超量入库？
        </Paragraph>
      </div>
    ),
  });
}

export function openUnderReceiptInboundConfirm({
  materialCode,
  orderedQty,
  receiptQty,
  registeredQty,
}) {
  return openReceiptQtyChoice({
    title: '本次到货少于登记数量',
    confirmText: `确认按 ${receiptQty} 入库`,
    content: (
      <div>
        <Paragraph style={{ marginBottom: 8 }}>
          物料 <Text strong>{materialCode}</Text>
        </Paragraph>
        <Paragraph style={{ marginBottom: 4 }}>采购数量（参考）：{orderedQty}</Paragraph>
        <Paragraph style={{ marginBottom: 4 }}>登记到货：{registeredQty}</Paragraph>
        <Paragraph style={{ marginBottom: 8 }}>本次核对入库：{receiptQty}</Paragraph>
        <Paragraph type="secondary" style={{ marginBottom: 0 }}>
          分批到货很常见，这不一定是错误。请确认是否按实收数量入库。
        </Paragraph>
      </div>
    ),
  });
}

/**
 * 操作即时提醒：二选一
 * @returns {Promise<boolean>}
 */
export function openOperationConfirm({
  title,
  content,
  okText = '确认继续',
  cancelText = '返回修改',
  width = 520,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => {
      if (settled) return;
      settled = true;
      resolve(v);
    };
    const instance = Modal.confirm({
      title: `⚠️ ${title}`,
      width,
      icon: null,
      closable: true,
      maskClosable: false,
      content,
      footer: () => (
        <Space style={{ width: '100%', justifyContent: 'flex-end' }}>
          <Button
            onClick={() => {
              instance.destroy();
              finish(false);
            }}
          >
            {cancelText}
          </Button>
          <Button
            type="primary"
            onClick={() => {
              instance.destroy();
              finish(true);
            }}
          >
            {okText}
          </Button>
        </Space>
      ),
      onCancel: () => finish(false),
    });
  });
}

export function openOverReceiptConfirm({
  materialCode,
  orderedQty,
  receivedQty = 0,
  receiptQty,
}) {
  const totalAfter = (Number(receivedQty) || 0) + (Number(receiptQty) || 0);
  const overOrderedQty = Math.max(0, totalAfter - (Number(orderedQty) || 0));
  if (!(overOrderedQty > 0)) return Promise.resolve('confirm');
  return openReceiptQtyChoice({
    title: `到货超采购数量 ${overOrderedQty}`,
    confirmText: `确认按 ${receiptQty} 登记`,
    content: (
      <div>
        <Paragraph style={{ marginBottom: 8 }}>
          采购 <Text strong>{materialCode}</Text> × {orderedQty}
        </Paragraph>
        <Paragraph style={{ marginBottom: 4 }}>已到货：{receivedQty}</Paragraph>
        <Paragraph style={{ marginBottom: 4 }}>本次到货：{receiptQty}</Paragraph>
        <Paragraph type="warning" style={{ marginBottom: 8 }}>
          合计 {totalAfter}，超出采购数量 {overOrderedQty}
        </Paragraph>
        <Paragraph type="secondary" style={{ marginBottom: 0 }}>
          确认后将登记到采购待入库，仓库核对时可再改实收数量。
        </Paragraph>
      </div>
    ),
  }).then((a) => (a === 'confirm' ? true : a === 'draft' ? 'draft' : false));
}

export function openPurchaseQtyConfirm({ materialCode, shortageQty, purchaseQty }) {
  const shortage = Number(shortageQty) || 0;
  const purchase = Number(purchaseQty) || 0;
  if (!(purchase > shortage + 1e-9)) return Promise.resolve(true);
  const over = Math.round((purchase - shortage) * 1000) / 1000;
  return openOperationConfirm({
    title: '采购数量高于当前缺料',
    okText: `继续采购 ${purchase}`,
    content: (
      <div>
        {materialCode ? (
          <Paragraph style={{ marginBottom: 8 }}>
            物料 <Text strong>{materialCode}</Text>
          </Paragraph>
        ) : null}
        <Paragraph style={{ marginBottom: 4 }}>当前缺料：{shortage}</Paragraph>
        <Paragraph style={{ marginBottom: 4 }}>本次采购：{purchase}</Paragraph>
        <Paragraph style={{ marginBottom: 8 }}>超出：{over}</Paragraph>
        <Paragraph type="secondary" style={{ marginBottom: 0 }}>
          可能原因：最小采购量、包装数量、价格/起订量、备货需求等。请确认是否继续。
        </Paragraph>
      </div>
    ),
  });
}
