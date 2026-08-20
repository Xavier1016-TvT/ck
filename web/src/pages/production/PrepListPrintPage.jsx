import { useEffect, useState } from 'react';
import { Button, Typography, message } from 'antd';
import { useParams } from 'react-router-dom';
import { fetchPrepList, markPrepListPrinted } from '../../api/workOrders';

const { Title, Text } = Typography;

function todayText() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10);
}

export default function PrepListPrintPage() {
  const { id } = useParams();
  const [data, setData] = useState(null);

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

  if (!data) return null;
  const wo = data.workOrder || {};
  const items = data.items || [];

  return (
    <div className="prep-print">
      <style>{`
        @page { size: A4 landscape; margin: 10mm; }
        body { background: #fff; }
        .prep-print { font-family: "Microsoft YaHei", SimSun, sans-serif; color: #000; padding: 8px 12px; }
        .prep-print-actions { margin-bottom: 12px; }
        .prep-print h1 { font-size: 18px; margin: 0 0 8px; text-align: center; }
        .prep-meta { display: flex; flex-wrap: wrap; gap: 12px 24px; font-size: 13px; margin-bottom: 8px; }
        .prep-table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .prep-table th, .prep-table td { border: 1px solid #000; padding: 4px 6px; }
        .prep-table th { background: #f5f5f5; font-weight: 600; }
        .prep-check { width: 28px; height: 14px; border: 1px solid #000; display: inline-block; }
        .prep-foot { margin-top: 12px; font-size: 12px; display: flex; justify-content: space-between; }
        @media print {
          .prep-print-actions { display: none !important; }
          .prep-print { padding: 0; }
        }
      `}</style>
      <div className="prep-print-actions">
        <Button type="primary" onClick={() => window.print()}>
          打印
        </Button>
      </div>
      <Title level={4} style={{ textAlign: 'center', marginTop: 0 }}>
        生产备料表
      </Title>
      <div className="prep-meta">
        <span>订单号：{wo.orderNo}</span>
        <span>产品：{wo.productName || wo.productCode}</span>
        <span>生产数量：{wo.planQty}</span>
        <span>外协厂：{wo.smtFactory || '-'}</span>
        <span>日期：{data.printedAt ? String(data.printedAt).slice(0, 10) : todayText()}</span>
      </div>
      <table className="prep-table">
        <thead>
          <tr>
            <th style={{ width: 36 }}>序号</th>
            <th style={{ width: 88 }}>物料编码</th>
            <th>物料名称</th>
            <th>规格型号</th>
            <th style={{ width: 70 }}>BOM需求</th>
            <th style={{ width: 70 }}>外协库存</th>
            <th style={{ width: 70 }}>本次寄送</th>
            <th style={{ width: 70 }}>实际寄送</th>
            <th style={{ width: 90 }}>备注</th>
            <th style={{ width: 56 }}>配料确认</th>
          </tr>
        </thead>
        <tbody>
          {items.map((r, i) => (
            <tr key={r.id}>
              <td>{i + 1}</td>
              <td>{r.materialCode}</td>
              <td>{r.materialName || ''}</td>
              <td>{r.spec || ''}</td>
              <td>
                {r.bomQty}
                {(r.sources || []).length > 1 ? (
                  <div style={{ fontSize: 10, color: '#666' }}>
                    {(r.sources || []).map((s) => `${s.assemblyName || '组成'} ${s.bomQty}`).join('；')}
                  </div>
                ) : null}
              </td>
              <td>{r.factoryStock}</td>
              <td>{r.planQty}</td>
              <td>{r.actualQty == null ? '' : r.actualQty}</td>
              <td>{r.remark || ''}</td>
              <td style={{ textAlign: 'center' }}>
                <span className="prep-check" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="prep-foot">
        <Text>仓库对料人：____________</Text>
        <Text>复核：____________</Text>
        <Text>送厂确认：____________</Text>
      </div>
    </div>
  );
}
