import { Typography } from 'antd';

const { Text } = Typography;

const DOT = {
  done: { bg: '#389e0d', color: '#fff' },
  current: { bg: '#1677ff', color: '#fff' },
  wait: { bg: '#f0f0f0', color: '#8c8c8c' },
  warn: { bg: '#d46b08', color: '#fff' },
};

export default function ProductionProgress({ steps = [] }) {
  return (
    <div>
      {steps.map((s, i) => {
        const tone = DOT[s.tone] || DOT.wait;
        return (
          <div key={s.key} style={{ display: 'flex', gap: 12 }}>
            <div style={{ width: 22, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <div
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: '50%',
                  background: tone.bg,
                  color: tone.color,
                  fontSize: 11,
                  lineHeight: '18px',
                  textAlign: 'center',
                  flex: '0 0 auto',
                }}
              >
                {s.tone === 'done' ? '✓' : s.tone === 'current' ? '●' : s.tone === 'warn' ? '!' : ''}
              </div>
              {i < steps.length - 1 ? (
                <div style={{ width: 2, flex: 1, minHeight: 16, background: '#e8e8e8', margin: '2px 0' }} />
              ) : null}
            </div>
            <div style={{ paddingBottom: i < steps.length - 1 ? 12 : 0 }}>
              <Text strong={s.tone === 'current'}>{s.label}</Text>
              {s.extra ? (
                <Text type={s.tone === 'warn' ? 'warning' : 'secondary'} style={{ marginLeft: 8 }}>
                  {s.extra}
                </Text>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
