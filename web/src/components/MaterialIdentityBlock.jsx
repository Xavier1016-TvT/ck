import { Typography } from 'antd';
import { formatMaterialIdentityLines } from '../utils/materialIdentity';

const { Text } = Typography;

/**
 * 紧凑物料身份证块：编码·型号 / 品牌·封装·库存
 */
export default function MaterialIdentityBlock({
  material,
  quantity,
  showStock = true,
  compact = false,
  style,
}) {
  const raw = material || {};
  const m = showStock
    ? {
        ...raw,
        quantity: quantity ?? raw.quantity ?? raw.currentQty ?? raw.stockQty,
      }
    : { ...raw, quantity: undefined, currentQty: undefined, stockQty: undefined };

  const { title, subtitle } = formatMaterialIdentityLines(m);

  return (
    <div style={{ minWidth: 0, lineHeight: 1.35, ...style }}>
      <div
        style={{
          fontWeight: compact ? 500 : 600,
          fontSize: compact ? 13 : 14,
          wordBreak: 'break-all',
        }}
      >
        {title}
      </div>
      {subtitle ? (
        <Text type="secondary" style={{ fontSize: 12, wordBreak: 'break-all' }}>
          {subtitle}
        </Text>
      ) : null}
    </div>
  );
}
