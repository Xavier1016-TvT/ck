import {createRoot} from 'react-dom/client';
import {StrictMode} from 'react';
import {BrowserRouter,useNavigate} from 'react-router-dom';
import {App} from 'antd';
import {AuthProvider,useAuth} from '../src/auth/AuthContext';
import Workspace from '../src/workspace/Workspace';
import '../src/index.css';
function Fixture(){
  window.testNavigate=useNavigate();
  const {loading}=useAuth();
  return loading?null:<><div style={{height:64}}/><div style={{margin:20}}><Workspace/></div></>;
}
history.replaceState(null,'','/home');
createRoot(document.getElementById('root')).render(<StrictMode><App><AuthProvider><BrowserRouter><Fixture/></BrowserRouter></AuthProvider></App></StrictMode>);
