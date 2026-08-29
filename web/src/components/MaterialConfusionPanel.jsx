import { useEffect, useState } from 'react';
import { Button, Space, Typography, message } from 'antd';
import {
  fetchMaterialConfusion,
  markMaterialConfusion,
  removeMaterialConfusion,
} from '../api/materials';
import { HighlightText } from './SimilarMaterialAlert';
import MaterialSelect from './MaterialSelect';

const { Text } = Typography;

function Field({ label, children }) {
  return (
    <div style={{ display: 'flex', gap: 6, fontSize: 12, lineHeight: 1.45, minWidth: 0 }}>
      <Text type="secondary" style={{ flex: '0 0 36px' }}>
        {label}
      </Text>
      <div style={{ minWidth: 0, flex: 1, wordBreak: 'break-all' }}>{children || '-'}</div>
    </div>
  );
}

function MatFields({ m, against }) {
  return (
    <div>
      <Field label="编码">
        {against ? <HighlightText value={m.materialCode} against={against.materialCode} /> : m.materialCode || '-'}
      </Field>
      <Field label="名称">
        {against ? (
          <HighlightText value={m.materialName || m.subcategory} against={against.materialName} />
        ) : (
          m.materialName || '-'
        )}
      </Field>
      <Field label="型号">
        {against ? <HighlightText value={m.spec} against={against.spec} /> : m.spec || '-'}
      </Field>
      <Field label="品牌">
        {against ? <HighlightText value={m.brand} against={against.brand} /> : m.brand || '-'}
      </Field>
      <Field label="规格">
        {against ? <HighlightText value={m.package} against={against.package} /> : m.package || '-'}
      </Field>
      {m.matchReason ? (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {m.matchReason}
        </Text>
      ) : null}
    </div>
  );
}

/**
 * 物料档案：系统匹配候选 + 人工确认的易混淆关系
 */
export default function MaterialConfusionPanel({ materialId, current, canEdit }) {
  const [board, setBoard] = useState(null);
  const [busy, setBusy] = useState(null);
  const [pickId, setPickId] = useState();

  async function load() {
    if (!materialId) return;
    try {
      setBoard(await fetchMaterialConfusion(materialId));
    } catch (e) {
      message.error(e.message || '加载易混淆物料失败');
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [materialId]);

  const me = board?.current || current || {};

  async function run(key, fn) {
    setBusy(key);
    try {
      setBoard(await fn());
    } catch (e) {
      message.error(e.message || '操作失败');
    } finally {
      setBusy(null);
    }
  }

  async function addPicked() {
    const id = Number(pickId);
    if (!id) {
      message.warning('请先搜索并选择物料');
      return;
    }
    if (id === Number(materialId)) {
      message.warning('不能把自己加进去');
      return;
    }
    if ((board?.confirmed || []).some((m) => Number(m.id) === id)) {
      message.info('已经是易混淆物料');
      setPickId();
      return;
    }
    setBusy('add');
    try {
      setBoard(await markMaterialConfusion(materialId, id, 'confused'));
      setPickId();
      message.success('已添加');
    } catch (e) {
      message.error(e.message || '添加失败');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ marginBottom: 6 }}>
        <Text strong>易混淆物料</Text>
        <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
          可搜索添加，或从下面系统匹配里标记。确认后出入库才会提醒
        </Text>
      </div>

      {canEdit ? (
        <div style={{ display: 'flex', gap: 8, marginBottom: 10, alignItems: 'center' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <MaterialSelect
              value={pickId}
              compact={false}
              placeholder="搜索编码 / 型号，手动添加"
              onChange={(id) => setPickId(id)}
            />
          </div>
          <Button htmlType="button" type="primary" loading={busy === 'add'} onClick={addPicked}>
            添加
          </Button>
        </div>
      ) : null}

      {(board?.confirmed || []).length ? (
        <div style={{ marginBottom: 10 }}>
          <Text style={{ fontSize: 12 }}>已确认易混淆</Text>
          {(board.confirmed || []).map((m) => (
            <div
              key={m.id}
              style={{
                display: 'flex',
                gap: 8,
                alignItems: 'flex-start',
                padding: '6px 8px',
                marginTop: 6,
                background: '#fffbe6',
                border: '1px solid #ffe58f',
                borderRadius: 6,
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <MatFields m={m} against={me} />
              </div>
              {canEdit ? (
                <Button
                  size="small"
                  danger
                  loading={busy === `rm-${m.id}`}
                  onClick={() =>
                    run(`rm-${m.id}`, () => removeMaterialConfusion(materialId, m.id))
                  }
                >
                  解除易混淆
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <Text type="secondary" style={{ display: 'block', marginBottom: 8, fontSize: 12 }}>
          还没有确认的易混淆关系
        </Text>
      )}

      <Text style={{ fontSize: 12 }}>系统匹配</Text>
      {(board?.candidates || []).length ? (
        (board.candidates || []).map((m) => (
          <div
            key={m.id}
            style={{
              display: 'flex',
              gap: 8,
              alignItems: 'flex-start',
              padding: '6px 8px',
              marginTop: 6,
              background: '#fafafa',
              border: '1px dashed #d9d9d9',
              borderRadius: 6,
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <MatFields m={m} against={me} />
            </div>
            {canEdit ? (
              <Space size={4} wrap>
                <Button
                  size="small"
                  type="primary"
                  loading={busy === `mk-${m.id}`}
                  onClick={() =>
                    run(`mk-${m.id}`, () => markMaterialConfusion(materialId, m.id, 'confused'))
                  }
                >
                  标记为易混淆
                </Button>
                <Button
                  size="small"
                  loading={busy === `ig-${m.id}`}
                  onClick={() =>
                    run(`ig-${m.id}`, () => markMaterialConfusion(materialId, m.id, 'ignored'))
                  }
                >
                  忽略
                </Button>
              </Space>
            ) : null}
          </div>
        ))
      ) : (
        <Text type="secondary" style={{ display: 'block', marginTop: 4, fontSize: 12 }}>
          没有更多候选
        </Text>
      )}

      {(board?.ignored || []).length ? (
        <details style={{ marginTop: 8 }}>
          <summary style={{ cursor: 'pointer', fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            已忽略 {board.ignored.length} 个
          </summary>
          {(board.ignored || []).map((m) => (
            <div
              key={m.id}
              style={{
                display: 'flex',
                gap: 8,
                alignItems: 'center',
                padding: '4px 0',
                fontSize: 12,
              }}
            >
              <span style={{ flex: 1, minWidth: 0 }}>
                {m.materialCode} · {m.spec || m.materialName || '-'}
              </span>
              {canEdit ? (
                <Button
                  type="link"
                  size="small"
                  style={{ padding: 0, height: 'auto' }}
                  loading={busy === `unig-${m.id}`}
                  onClick={() =>
                    run(`unig-${m.id}`, () => removeMaterialConfusion(materialId, m.id))
                  }
                >
                  取消忽略
                </Button>
              ) : null}
            </div>
          ))}
        </details>
      ) : null}
    </div>
  );
}
