import { createRoot } from 'react-dom/client';
import { BrowserRouter, useNavigate } from 'react-router-dom';
import { App } from 'antd';
import { AuthProvider, useAuth } from '../src/auth/AuthContext';
import Workspace from '../src/workspace/Workspace';

// Exercise the real Workspace/routes/editors, with a navigation bridge for tests.
export function TestWorkspace() {
  window.testNavigate = useNavigate();
  const { loading } = useAuth();
  return loading ? null : <Workspace />;
}
history.replaceState(null, '', '/inventory');
createRoot(document.getElementById('root')).render(
  <App><AuthProvider><BrowserRouter><TestWorkspace /></BrowserRouter></AuthProvider></App>
);
