import {useContext,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {App} from 'antd';
import {flushSync} from 'react-dom';
import {WorkspacePageContext,useUnsavedChanges} from './WorkspaceContext';
import {readLocal,writeLocal,removeLocal} from './localState';

// Only explicitly opted-in, editable fields enter this store. No automatic POST.
export function useLocalDraft({name,ready=true,enabled=true,value,apply,serverRevision='new'}) {
  const page=useContext(WorkspacePageContext);
  const {modal,message}=App.useApp();
  const key=page?.draftPrefix ? page.draftPrefix+name : null;
  const serialized=JSON.stringify(value);
  const state=useRef({key:null,initialized:false,discarded:false,pending:false,baseline:null,revision:null});
  const latest=useRef();
  latest.current={value,serialized,apply,ready,enabled,serverRevision,page,modal,message};
  const [,render]=useState(0);
  const timer=useRef(null);
  const flush=()=>{
    clearTimeout(timer.current);
    const current=state.current, now=latest.current;
    if(!key||!current.initialized||current.discarded||current.pending||!now.ready||!now.enabled) return;
    if(current.baseline===now.serialized) { removeLocal(key); return; }
    writeLocal(key,{version:1,path:page.path,revision:current.revision,value:now.value,updatedAt:Date.now()});
  };
  const clear=(...next)=>{
    clearTimeout(timer.current);
    state.current.baseline=next.length ? JSON.stringify(next[0]) : latest.current.serialized;
    state.current.saved=true;
    state.current.pending=false;
    if(key) removeLocal(key);
    render(n=>n+1);
  };
  latest.current.clear=clear;
  useUnsavedChanges(!!key&&ready&&enabled&&state.current.initialized&&
    (state.current.pending||state.current.baseline!==serialized));

  useLayoutEffect(()=>{
    if(!key||!ready||!enabled) return undefined;
    const current=state.current;
    if(current.key===key&&current.initialized) return undefined;
    Object.assign(current,{key,initialized:true,discarded:false,pending:false,baseline:latest.current.serialized,revision:latest.current.serverRevision});
    const saved=readLocal(key);
    if(!saved||saved.version!==1||saved.path!==latest.current.page.path) return undefined;
    let alive=true, dialog,finish;
    current.pending=true;
    const restore=async()=>{
      finish=latest.current.page.beginRestore?.();
      try {
        await latest.current.apply(saved.value,()=>alive&&latest.current.serialized===current.baseline);
        if(alive) latest.current.message.info({key:`restored-${key}`,content:'已恢复本机未保存草稿，尚未提交正式单据。'});
        if(alive)current.pending=false;
      } catch {
        if(alive)latest.current.message.error('本机草稿暂未恢复，已保留暂存。请保留当前输入后重新打开页面重试。');
      } finally {finish?.();if(alive)render(n=>n+1);}
    };
    if(saved.revision!==latest.current.serverRevision){
      dialog=latest.current.modal.confirm({title:'服务器单据已更新',content:'本机草稿基于较早版本。请选择保留服务器内容，或将本机草稿恢复到编辑区供核对；不会自动保存到服务器。',
        okText:'恢复本机草稿',cancelText:'使用服务器内容',onOk:restore,onCancel:()=>{if(alive)latest.current.clear();}});
    } else void restore();
    render(n=>n+1);
    return ()=>{
      alive=false;dialog?.destroy();finish?.();
      // Development StrictMode and hot reload replay effects. A cancelled
      // restoration must be retried instead of leaving a permanently pending row.
      if(current.pending)current.initialized=false;
    };
  },[key,ready,enabled]);

  useEffect(()=>{
    const current=state.current;
    if(current.initialized&&!current.pending){
      if(current.revision!==serverRevision&&(current.saved||current.baseline===current.previousSerialized)){
        current.baseline=serialized;current.saved=false;
      }
      if(current.baseline===serialized)current.revision=serverRevision;
    }
    current.previousSerialized=serialized;
  },[serverRevision,serialized]);

  const flushRef=useRef(flush);flushRef.current=flush;
  useEffect(()=>{
    if(!key) return undefined;
    timer.current=setTimeout(()=>flushRef.current(),500);
    return ()=>clearTimeout(timer.current);
  },[key,serialized,ready,enabled,serverRevision]);
  useEffect(()=>{
    if(!key) return undefined;
    const save=()=>{flushSync(()=>{});flushRef.current();};
    const hidden=()=>{if(document.visibilityState==='hidden')save();};
    const discard=()=>{state.current.discarded=true;clearTimeout(timer.current);removeLocal(key);};
    page.discarders.set(key,discard);
    window.addEventListener('pagehide',save);
    document.addEventListener('visibilitychange',hidden);
    document.addEventListener('freeze',save);
    return ()=>{flushRef.current();page.discarders.delete(key);window.removeEventListener('pagehide',save);document.removeEventListener('visibilitychange',hidden);document.removeEventListener('freeze',save);};
  },[key,page?.discarders]);
  clear.confirmDiscard=async()=>{
    if(!state.current.initialized||(!state.current.pending&&state.current.baseline===latest.current.serialized))return true;
    return !!await modal.confirm({title:'放弃未保存内容？',content:'将清除本机暂存，不会修改正式单据。',okText:'放弃并关闭',cancelText:'继续编辑',okButtonProps:{danger:true}});
  };
  return clear;
}
