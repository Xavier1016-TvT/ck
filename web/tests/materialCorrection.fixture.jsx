import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from 'antd';
import { AuthProvider, useAuth } from '../src/auth/AuthContext';
import { WorkspacePageContext } from '../src/workspace/WorkspaceContext';
import MaterialArchiveModal from '../src/pages/materials/MaterialArchiveModal';
const guards = new Map();
if (new URLSearchParams(location.search).has('manual')) {
  const session = await (await fetch('/__material_test_session')).json();
  localStorage.setItem('smt_inventory_token', session.token);
  history.replaceState(null, '', `?id=${session.materialId}&manual=1`);
}
export function Fixture() {
  const { loading } = useAuth();
  const [active, setActive] = useState(true);
  window.setTestActive = setActive;
  window.testDirty = () => [...guards.values()].some((guard) => guard());
  return loading ? null : <WorkspacePageContext.Provider value={{ active, guards }}><MaterialArchiveModal open materialId={Number(new URLSearchParams(location.search).get('id'))} onClose={() => {}} /></WorkspacePageContext.Provider>;
}
createRoot(document.getElementById('root')).render(<App><AuthProvider><BrowserRouter><Fixture /></BrowserRouter></AuthProvider></App>);
