import { Table } from 'antd';
import { PAGE_HEADER_HEIGHT } from '../constants/layout';
import { useContext } from 'react';
import { WorkspacePageContext } from '../workspace/WorkspaceContext';

function hasInnerYScroll(scroll) {
  return Boolean(scroll && typeof scroll === 'object' && scroll.y != null);
}

/**
 * 长列表默认固定表头：页面滚动时列名始终贴在顶栏下方，并与数据列对齐。
 * 弹层 / 展开行等嵌套表传入 sticky={false}；已设 scroll.y 的表保持内部滚动，不再叠一层页面吸顶。
 */
export default function StickyTable({ sticky, scroll, className, ...rest }) {
  const inWorkspace = useContext(WorkspacePageContext);
  const offsetHeader = PAGE_HEADER_HEIGHT + (inWorkspace ? 52 : 0);
  const resolvedSticky = (() => {
    if (sticky === false) return false;
    if (sticky === undefined && hasInnerYScroll(scroll)) return false;
    if (sticky === true || sticky === undefined) {
      return { offsetHeader };
    }
    return { offsetHeader, ...sticky };
  })();

  return (
    <Table
      {...rest}
      columns={rest.columns?.map((column) => column.dataIndex !== 'materialCode' ? column : {
        ...column,
        render: (value, row, index) => <>
          {column.render ? column.render(value, row, index) : value}
          {row.currentMaterialCode && row.currentMaterialCode !== value && <small style={{ display: 'block', color: '#ad6800', whiteSpace: 'normal' }}>当前：{row.currentMaterialCode}</small>}
        </>,
      })}
      scroll={scroll}
      sticky={resolvedSticky}
      className={['app-sticky-table', className].filter(Boolean).join(' ')}
    />
  );
}
