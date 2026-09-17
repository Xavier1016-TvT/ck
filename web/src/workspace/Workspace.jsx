import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { App, ConfigProvider, Tabs } from 'antd';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { WorkspacePageContext } from './WorkspaceContext';
import WorkspaceRoutes from './WorkspaceRoutes';

const titles = {
  'loose-materials': '散料',
  home: '工作台', dashboard: '生产看板', materials: '物料档案', users: '用户档案',
  products: '产品档案', boms: 'BOM 资料', production: '生产单', purchases: '采购单',
  inventory: '库存总览', inbounds: '入库单', outbounds: '出库单', adjusts: '盘点',
  kits: '配料单', 'pending-stock': '待入库', 'material-convert': '物料转换',
  'stock-transactions': '库存流水',
};
const home = { pathname: '/home', search: '', hash: '', state: null, key: 'workspace-home' };
function titleFor(path) {
  const [, section, id, extra] = path.split('/');
  if (path === '/production/returns') return '批量贴回';
  if (path === '/purchases/suppliers') return '供应商';
  if (section === 'pending-stock') return id === 'production' ? '生产待入库' : '采购待入库';
  const title = titles[section] || '业务页面';
  if (!id) return title;
  if (id === 'new') return `新建${title}`;
  if (id === 'requests') return `采购需求 #${extra}`;
  return `${title} #${id}${extra === 'prep' ? ' · 备料' : ''}`;
}
function newTab(location) {
  return { key: location.pathname, location, guards: new Map(), scroll: { x: 0, y: 0 } };
}

function Page({ tab, active }) {
  const root = useRef(null);
  const getContainer = useCallback(() => root.current, []);
  const context = useMemo(() => ({ active, guards: tab.guards }), [active, tab.guards]);
  useLayoutEffect(() => {
    if (!active) return undefined;
    window.scrollTo(tab.scroll.x, tab.scroll.y);
    const record = () => { tab.scroll = { x: window.scrollX, y: window.scrollY }; };
    window.addEventListener('scroll', record, { passive: true });
    return () => window.removeEventListener('scroll', record);
  }, [active, tab]);
  return (
    <div ref={root} className="workspace-page" hidden={!active}>
      <WorkspacePageContext.Provider value={context}>
        <ConfigProvider getPopupContainer={getContainer}>
          <WorkspaceRoutes location={tab.location} />
        </ConfigProvider>
      </WorkspacePageContext.Provider>
    </div>
  );
}

export default function Workspace() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  const { modal } = App.useApp();
  const [tabs, setTabs] = useState(() => location.pathname === '/home'
    ? [newTab(location)] : [newTab(home), newTab(location)]);
  const previous = useRef(location);
  const closing = useRef(new Set());

  useLayoutEffect(() => {
    const oldLocation = previous.current;
    previous.current = location;
    setTabs((current) => {
      const existing = current.find((t) => t.location.pathname === location.pathname);
      // A new document becoming a saved document replaces its own tab.
      const savedNew = navigationType === 'REPLACE' && oldLocation.pathname.endsWith('/new') &&
        location.pathname !== oldLocation.pathname &&
        oldLocation.pathname.split('/')[1] === location.pathname.split('/')[1];
      let next = savedNew ? current.filter((t) => t.location.pathname !== oldLocation.pathname) : current;
      if (existing) {
        // Returning without explicit search restores that page's last URL state.
        const nextLocation = location.search || oldLocation.pathname === location.pathname
          ? location : { ...location, search: existing.location.search, hash: existing.location.hash };
        next = next.map((t) => t === existing ? { ...t, location: nextLocation } : t);
      } else next = [...next, newTab(location)];
      return next;
    });
  }, [location, navigationType]);

  const activeKey = tabs.find((t) => t.location.pathname === location.pathname)?.key;
  const close = async (key) => {
    const target = tabs.find((t) => t.key === key);
    if (!target || target.location.pathname === '/home' || closing.current.has(key)) return;
    closing.current.add(key);
    try {
      if ([...target.guards.values()].some((check) => check())) {
        const accepted = await modal.confirm({
          title: '关闭未保存的页签？',
          content: '此页签存在未保存内容。关闭后将丢弃这些内容，已保存的业务数据不受影响。',
          okText: '放弃并关闭', cancelText: '继续编辑', okButtonProps: { danger: true },
        });
        if (!accepted) return;
      }
      const index = tabs.indexOf(target);
      const remaining = tabs.filter((t) => t.key !== key);
      setTabs(remaining);
      if (target.location.pathname === location.pathname) {
        const fallback = remaining[Math.max(0, index - 1)] || remaining[0];
        navigate(fallback.location.pathname + fallback.location.search + fallback.location.hash, { replace: true });
      }
    } finally { closing.current.delete(key); }
  };
  return (
    <>
      <div className="workspace-tabs">
        <Tabs type="editable-card" hideAdd activeKey={activeKey}
          items={tabs.map((tab) => ({ key: tab.key, label: titleFor(tab.location.pathname), closable: tab.location.pathname !== '/home' }))}
          onChange={(key) => {
            const tab = tabs.find((t) => t.key === key);
            navigate(tab.location.pathname + tab.location.search + tab.location.hash);
          }}
          onEdit={(key, action) => { if (action === 'remove') void close(key); }}
        />
      </div>
      {tabs.map((tab) => <Page key={tab.key} tab={tab} active={tab.location.pathname === location.pathname} />)}
    </>
  );
}
