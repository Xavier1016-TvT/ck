import { useEffect, useState } from 'react';
import { Button, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { looseSummary } from '../api/looseMaterials';
import { useWorkspaceActive } from '../workspace/WorkspaceContext';
export default function LooseMaterialSummary({ materialId, open }) {
  const active=useWorkspaceActive();
  const navigate=useNavigate();
  const [data,setData]=useState(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!open || !active || !materialId)return;
    let cancelled=false;setData(null);setError('');
    looseSummary(materialId).then(d=>{if(!cancelled)setData(d);}).catch(e=>{if(!cancelled)setError(e.message);});
    return ()=>{cancelled=true;};
  },[materialId,open,active]);
  return <div style={{marginBottom:12}}>
    <Typography.Text>散料：{error ? '查询失败：'+error : !data ? '查询中…' : data.hasAvailable ? '有 / '+data.zones.map(z=>z.name).join('、') : '暂无有料登记'}</Typography.Text>
    <Button type="link" onClick={()=>navigate(`/loose-materials?materialId=${materialId}`)}>查看登记</Button>
    <Typography.Text type="secondary">仅供人工参考，不计入正式库存</Typography.Text>
  </div>;
}
