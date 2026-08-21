import { Card, Statistic, Typography } from 'antd';
import { PRODUCTION_FLOW } from '../constants/productionFlow';

const { Text } = Typography;

function fmtPcs(n) {
  return `${Number(n || 0).toLocaleString()} PCS`;
}

export default function ProductionFlowBar({ counts = {}, planQty, value, onChange }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'stretch',
        gap: 8,
        marginBottom: 16,
        flexWrap: 'wrap',
      }}
    >
      {PRODUCTION_FLOW.map((s) => {
        const active = value === s.key;
        return (
          <Card
            key={s.key}
            size="small"
            hoverable
            onClick={() => onChange?.(active ? undefined : s.key)}
            style={{
              flex: 1,
              minWidth: 140,
              cursor: 'pointer',
              borderColor: active ? s.color : undefined,
            }}
          >
            <Statistic
              title={s.label}
              value={counts[s.key] || 0}
              suffix="单"
              valueStyle={{ color: s.color, fontSize: 22 }}
            />
            <Text type="secondary">共 {fmtPcs(planQty?.[s.key])}</Text>
          </Card>
        );
      })}
    </div>
  );
}
