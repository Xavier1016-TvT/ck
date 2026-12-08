import {useContext,useEffect,useRef,useState} from 'react';
import {WorkspacePageContext} from './WorkspaceContext';
import {flushSync} from 'react-dom';
import {pickFields,readLocal,writeLocal,removeLocal} from './localState';

// Opt-in list filters/pagination only. This is not a business draft or a cache.
export function usePageState(name,initial) {
  const page=useContext(WorkspacePageContext),key=page?.viewPrefix? page.viewPrefix+name:null;
  const [value,setValue]=useState(()=>{
    const saved=key?readLocal(key):null,base=typeof initial==='function'?initial():initial;
    if(saved?.version!==1||saved.path!==page?.path)return base;
    if(base&&typeof base==='object')return {...base,...pickFields(saved.value,Object.keys(base))};
    if(typeof base==='number')return Number.isFinite(saved.value)&&saved.value>0?saved.value:base;
    return typeof saved.value==='string'||saved.value===undefined?saved.value:base;
  });
  const latest=useRef(value);latest.current=value;
  const discarded=useRef(false);
  const flush=()=>{if(key&&!discarded.current)writeLocal(key,{version:1,path:page.path,value:latest.current});};
  const flushRef=useRef(flush);flushRef.current=flush;
  useEffect(()=>{const timer=setTimeout(()=>flushRef.current(),500);return()=>clearTimeout(timer);},[value,key]);
  useEffect(()=>{
    if(!key)return undefined;
    const save=()=>{flushSync(()=>{});flushRef.current();},hidden=()=>{if(document.visibilityState==='hidden')save();};
    page.discarders.set(key,()=>{discarded.current=true;removeLocal(key);});
    window.addEventListener('pagehide',save);document.addEventListener('freeze',save);document.addEventListener('visibilitychange',hidden);
    return()=>{flushRef.current();page.discarders.delete(key);window.removeEventListener('pagehide',save);document.removeEventListener('freeze',save);document.removeEventListener('visibilitychange',hidden);};
  },[key,page?.discarders]);
  return [value,setValue];
}
