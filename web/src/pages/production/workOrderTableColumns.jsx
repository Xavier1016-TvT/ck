import { Tag, Typography } from 'antd';
import { PRODUCTION_FLOW_COLOR } from '../../constants/productionFlow';

const { Text } = Typography;

export function workOrderTableColumns() {
  return [
    { title: '生产单号', dataIndex: 'orderNo', width: 150 },
    {
      title: '产品/项目',
      render: (_, r) => (
        <span>
          {r.productName || r.productCode || '-'}
          {r.customerProject ? <Text type="secondary">　{r.customerProject}</Text> : null}
        </span>
      ),
    },
    { title: '需求数量', dataIndex: 'planQty', width: 90 },
    {
      title: '备料情况',
      dataIndex: 'prepSituation',
      width: 100,
      render: (v, r) => (
        <Tag color={v === 'ready' ? 'success' : 'processing'}>{r.prepSituationLabel || '备料中'}</Tag>
      ),
    },
    { title: '已贴回', dataIndex: 'returnedQty', width: 80 },
    { title: '待贴回', dataIndex: 'pendingReturnQty', width: 80 },
    {
      title: '外协厂',
      dataIndex: 'smtFactory',
      width: 110,
      render: (v) => v || '-',
    },
    {
      title: '交期',
      dataIndex: 'dueDate',
      width: 110,
      render: (v) => v || '-',
    },
    {
      title: '状态',
      dataIndex: 'cockpitStatus',
      width: 90,
      render: (v, r) => <Tag color={PRODUCTION_FLOW_COLOR[v]}>{r.cockpitStatusLabel}</Tag>,
    },
  ];
}
