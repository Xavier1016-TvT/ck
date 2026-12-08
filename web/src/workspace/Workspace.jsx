import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, App, Button, ConfigProvider, Spin, Tabs } from 'antd';
import { UNSAFE_LocationContext, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { WorkspacePageContext } from './WorkspaceContext';
import WorkspaceRoutes from './WorkspaceRoutes';
import {useAuth} from '../auth/AuthContext';
import {request} from '../api/client';
import {canRestore,clearLocalPrefix,draftPrefix,viewPrefix,hasLocalPrefix,newInstance,openWorkspace,restoreEndpoint,saveWorkspace,STORAGE_ERROR_EVENT,storageError} from './localState';

const titles = {
  subcontract: '外协仓库',
  'loose-materials': '散料',
  home: '工作台', dashboard: '生产看板', materials: '物料档案', users: '用户档案',
  products: '产品档案', boms: 'BOM 资料', production: '生产单', purchases: '采购单',
  inventory: '库存总览', inbounds: '入库单', outbounds: '出库单', adjusts: '盘点',
  kits: '配料单', 'pending-stock': '待入库', 'material-convert': '物料转换',
  'stock-transactions': '库存流水',
};
const home = { pathname: '/home', search: '', hash: '', state: null, key: 'workspace-home' };
function titleFor(path) {
  if (path === '/subcontract/imports') return '外协基准导入';
  if (path === '/subcontract/compare') return '外协库存对照台';
  if (path === '/subcontract/orders') return '外协参考订单与备料';
  if (path === '/subcontract/factories') return '外协厂管理';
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
function newTab(location, saved) {
  return { key: location.pathname, instance:saved?.instance || newInstance(), location, guards: new Map(), discarders:new Map(),
    restored:!!saved, scroll: saved?.scroll || { x: 0, y: 0 } };
}

const Page = memo(function Page({ tab, active, scope, onInvalid, onPersist }) {
  const root = useRef(null);
  const [loaded,setLoaded]=useState(!tab.restored);
  const [restoreError,setRestoreError]=useState('');
  const [attempt,setAttempt]=useState(0);
  const [restoring,setRestoring]=useState(0);
  const beginRestore=useCallback(()=>{
    setRestoring(n=>n+1);let done=false;
    return ()=>{if(!done){done=true;setRestoring(n=>Math.max(0,n-1));}};
  },[]);
  const getContainer = useCallback(() => root.current, []);
  const context = useMemo(() => ({ active, guards: tab.guards,discarders:tab.discarders,path:tab.key,draftPrefix:draftPrefix(scope,tab.instance),viewPrefix:viewPrefix(scope,tab.instance),beginRestore }), [active,tab,scope,beginRestore]);
  useEffect(()=>{
    if(!active||loaded) return undefined;
    let cancelled=false;
    const endpoint=restoreEndpoint(tab.key);
    (endpoint ? request(endpoint) : Promise.resolve()).then(()=>{
      if(!cancelled){setRestoreError('');setLoaded(true);}
    }).catch(error=>{
      if(cancelled)return;
      if([403,404,410].includes(error.status)){onInvalid(tab.instance);return;}
      setRestoreError('暂时无法恢复此页面，未丢弃本机草稿。');
    });
    return ()=>{cancelled=true;};
  },[active,loaded,tab.key,tab.instance,onInvalid,attempt]);
  // Routes itself subscribes to the outer router even with an explicit location.
  // Give each retained page its own stable location, so switching another tab
  // cannot render all hidden tables. Auth and data invalidation still propagate.
  const routeContext = useMemo(() => ({ location: tab.location, navigationType: 'POP' }), [tab.location]);
  const routes = useMemo(() => <WorkspaceRoutes location={tab.location} />, [tab.location]);
  useLayoutEffect(() => {
    if (!active||!loaded) return undefined;
    const wanted={...tab.scroll};
    let restoring=true;
    const restore=()=>{
      if(!restoring)return;
      window.scrollTo(wanted.x,wanted.y);
      if(window.scrollY>=wanted.y)restoring=false;
    };
    const record = () => { if(!restoring){tab.scroll = { x: window.scrollX, y: window.scrollY };onPersist();} };
    const userScroll=()=>{restoring=false;record();};
    const observer=new ResizeObserver(restore);
    observer.observe(root.current);
    restore();
    window.addEventListener('scroll', record, { passive: true });
    window.addEventListener('wheel',userScroll,{passive:true});
    window.addEventListener('touchstart',userScroll,{passive:true});
    window.addEventListener('keydown',userScroll);
    return () => {observer.disconnect();window.removeEventListener('scroll',record);window.removeEventListener('wheel',userScroll);window.removeEventListener('touchstart',userScroll);window.removeEventListener('keydown',userScroll);};
  }, [active,tab,loaded,onPersist]);
  return (
    <div ref={root} className="workspace-page" data-workspace-path={tab.key} hidden={!active}>
      <div inert={restoring>0 ? true : undefined} aria-busy={restoring>0}>
      <WorkspacePageContext.Provider value={context}>
        <ConfigProvider getPopupContainer={getContainer}>
          <UNSAFE_LocationContext.Provider value={routeContext}>
            {loaded ? routes : restoreError ? <Alert type="warning" title={restoreError} action={<Button onClick={()=>setAttempt(n=>n+1)}>重试恢复</Button>}/> : active ? <span>正在恢复页面…</span> : null}
          </UNSAFE_LocationContext.Provider>
        </ConfigProvider>
      </WorkspacePageContext.Provider>
      </div>
      {restoring>0 ? <div role="status" style={{position:'absolute',inset:0,zIndex:20,background:'rgba(255,255,255,.8)',padding:24}}><Spin/> 正在恢复本机草稿…</div> : null}
    </div>
  );
});

export default function Workspace() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  const { modal } = App.useApp();
  const {user}=useAuth();
  const [recovery]=useState(()=>openWorkspace(user));
  const [tabs, setTabs] = useState(() => {
    const saved=recovery.tabs.map(tab=>newTab({pathname:tab.pathname,search:tab.search||'',hash:tab.hash||'',state:null,key:tab.instance},tab));
    if(!saved.some(tab=>tab.key==='/home'))saved.unshift(newTab(home));
    if(canRestore(location.pathname,user)&&!saved.some(tab=>tab.key===location.pathname))saved.push(newTab(location));
    return saved;
  });
  const bootstrap=useRef(true);
  const target=useRef(location.pathname==='/home' && tabs.some(tab=>tab.key===recovery.active) ? recovery.active : location.pathname);
  const [storageWarning,setStorageWarning]=useState(storageError);
  const tabsRef=useRef(tabs);tabsRef.current=tabs;
  const locationRef=useRef(location);locationRef.current=location;
  const navigateRef=useRef(navigate);navigateRef.current=navigate;
  const persistTimer=useRef(null);
  const persist=useCallback(()=>{
    if(bootstrap.current)return;
    // Browser history changes before React commits. A refresh immediately after
    // saving must record the new document URL, not the preceding /new render.
    const live={pathname:window.location.pathname,search:window.location.search,hash:window.location.hash,state:null};
    if(!canRestore(live.pathname,user))return;
    const current=tabsRef.current;
    saveWorkspace(recovery,current.some(tab=>tab.key===live.pathname)?current:[...current,newTab(live)],live.pathname);
  },[recovery,user]);
  const schedulePersist=useCallback(()=>{clearTimeout(persistTimer.current);persistTimer.current=setTimeout(persist,500);},[persist]);
  const onInvalid=useCallback(instance=>{
    setTabs(current=>current.filter(tab=>tab.instance!==instance));
    const invalid=tabsRef.current.find(tab=>tab.instance===instance);
    if(invalid?.key===locationRef.current.pathname)navigateRef.current('/home',{replace:true});
  },[]);
  const previous = useRef(location);
  const closing = useRef(new Set());

  useLayoutEffect(() => {
    if(bootstrap.current){
      const wanted=tabsRef.current.find(tab=>tab.key===target.current);
      if(wanted&&location.pathname!==wanted.key){navigate(wanted.location.pathname+wanted.location.search+wanted.location.hash,{replace:true});return;}
      bootstrap.current=false;
    }
    if(!canRestore(location.pathname,user)){navigate('/home',{replace:true});return;}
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
        // A tab activation changes browser history, not the cached page's URL
        // state. Keep its object identity to avoid a second full-page render.
        if (nextLocation.search === existing.location.search &&
            nextLocation.hash === existing.location.hash &&
            nextLocation.state === existing.location.state) return next;
        next = next.map((t) => t === existing ? { ...t, location: nextLocation } : t);
      } else next = [...next, newTab(location)];
      return next;
    });
  }, [location,navigationType,navigate,user]);

  useEffect(()=>{persist();},[tabs,location,persist]);
  useEffect(()=>{
    const warning=()=>setStorageWarning(storageError());
    const hidden=()=>{if(document.visibilityState==='hidden')persist();};
    window.addEventListener(STORAGE_ERROR_EVENT,warning);
    window.addEventListener('pagehide',persist);
    document.addEventListener('visibilitychange',hidden);
    document.addEventListener('freeze',persist);
    return ()=>{clearTimeout(persistTimer.current);persist();window.removeEventListener(STORAGE_ERROR_EVENT,warning);window.removeEventListener('pagehide',persist);document.removeEventListener('visibilitychange',hidden);document.removeEventListener('freeze',persist);};
  },[persist]);

  const activeKey = tabs.find((t) => t.location.pathname === location.pathname)?.key;
  const close = async (key) => {
    const target = tabs.find((t) => t.key === key);
    if (!target || target.location.pathname === '/home' || closing.current.has(key)) return;
    closing.current.add(key);
    try {
      if ([...target.guards.values()].some((check) => check())||hasLocalPrefix(draftPrefix(recovery.scope,target.instance))) {
        const accepted = await modal.confirm({
          title: '关闭未保存的页签？',
          content: '此页签存在未保存内容。关闭后将丢弃这些内容，已保存的业务数据不受影响。',
          okText: '放弃并关闭', cancelText: '继续编辑', okButtonProps: { danger: true },
        });
        if (!accepted) return;
      }
      const index = tabs.indexOf(target);
      target.discarders.forEach(discard=>discard());
      clearLocalPrefix(draftPrefix(recovery.scope,target.instance));
      clearLocalPrefix(viewPrefix(recovery.scope,target.instance));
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
      {storageWarning ? <Alert type="warning" title={storageWarning} showIcon/> : null}
      <div className="workspace-tabs">
        <Tabs type="editable-card" hideAdd activeKey={activeKey}
          items={tabs.filter(tab=>canRestore(tab.key,user)).map((tab) => ({ key: tab.key, label: titleFor(tab.location.pathname), closable: tab.location.pathname !== '/home' }))}
          onChange={(key) => {
            const tab = tabs.find((t) => t.key === key);
            navigate(tab.location.pathname + tab.location.search + tab.location.hash);
          }}
          onEdit={(key, action) => { if (action === 'remove') void close(key); }}
        />
      </div>
      {tabs.filter(tab=>canRestore(tab.key,user)).map((tab) => <Page key={tab.key} tab={tab} scope={recovery.scope} onInvalid={onInvalid} onPersist={schedulePersist} active={tab.location.pathname === location.pathname} />)}
    </>
  );
}
