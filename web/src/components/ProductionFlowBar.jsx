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
      {PRODUCTION_FLOW.map((s, i) => {
        const active = value === s.key;
        return (
          <div key={s.key} style={{ display: 'flex', alignItems: 'stretch', gap: 8, flex: 1, minWidth: 160 }}>
            {i > 0 ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  color: '#bfbfbf',
                  fontSize: 22,
                  flex: '0 0 auto',
                }}
              >
                →
              </div>
            ) : null}
            <Card
              size="small"
              hoverable
              onClick={() => onChange?.(active ? undefined : s.key)}
              style={{
                flex: 1,
                cursor: 'pointer',
                borderColor: active ? s.color : undefined,
                boxShadow: active ? `0 0 0 1px ${s.color}` : undefined,
              }}
            >
              <Statistic
                title={s.label}
                value={counts[s.key] || 0}
                suffix="个订单"
                valueStyle={{ color: s.color, fontSize: 22 }}
              />
              {planQty ? (
                <Text type="secondary">共 {fmtPcs(planQty[s.key])}</Text>
              ) : null}
            </Card>
          </div>
        );
      })}
    </div>
  );
}
