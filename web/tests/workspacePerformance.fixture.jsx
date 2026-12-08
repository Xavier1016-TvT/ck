import { Profiler } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, useNavigate } from 'react-router-dom';
import { App } from 'antd';
import { AuthProvider, useAuth } from '../src/auth/AuthContext';
import Workspace from '../src/workspace/Workspace';
import '../src/index.css';

window.workspaceCommits = [];
function Fixture() {
  window.testNavigate = useNavigate();
  const { loading } = useAuth();
  return loading ? null : <Profiler id="workspace" onRender={(_id, phase, duration) => {
    window.workspaceCommits.push({ phase, duration });
  }}><Workspace /></Profiler>;
}
history.replaceState(null, '', '/inventory');
createRoot(document.getElementById('root')).render(
  <App><AuthProvider><BrowserRouter><Fixture /></BrowserRouter></AuthProvider></App>
);
