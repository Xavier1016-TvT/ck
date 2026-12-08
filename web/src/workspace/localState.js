// Browser-only UI recovery. Never store tokens, uploads or server stock snapshots.
export const STORAGE_ERROR_EVENT = 'erp-workspace-storage-error';
let lastError = '';
export const storageError = () => lastError;
function failed() {
  lastError = '浏览器本地暂存不可用，刷新或关闭后可能丢失未保存内容。请先手动保留内容，或检查浏览器存储空间与权限。';
  window.dispatchEvent(new Event(STORAGE_ERROR_EVENT));
}
export function readLocal(key) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; }
  catch { failed(); return null; }
}
export function writeLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { failed(); return false; }
}
export function removeLocal(key) {
  try { localStorage.removeItem(key); return true; }
  catch { failed(); return false; }
}
export function clearLocalPrefix(prefix) {
  try {
    const keys = Array.from({length:localStorage.length}, (_,i)=>localStorage.key(i));
    keys.filter(key=>key?.startsWith(prefix)).forEach(key=>localStorage.removeItem(key));
  } catch { failed(); }
}
export function hasLocalPrefix(prefix) {
  try { return Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).some(key=>key?.startsWith(prefix)); }
  catch { failed(); return false; }
}
export const newInstance = () => crypto.randomUUID();
const lists = /^\/(home|dashboard|loose-materials|materials|users|products|boms|production|purchases|inventory|inbounds|outbounds|adjusts|kits|material-convert|stock-transactions)$/;
const details = /^\/(products|boms|production|purchases|kits)\/\d+(\/prep)?$|^\/(inbounds|outbounds|adjusts)\/(new|\d+)$/;
export function canRestore(path, user) {
  if (!user || typeof path !== 'string' || (!lists.test(path) && !details.test(path) &&
      !/^\/subcontract(\/(imports|factories|orders|compare))?$/.test(path) &&
      !/^\/pending-stock\/(purchase|production)$/.test(path) &&
      !/^\/production\/returns$|^\/purchases\/(suppliers|requests\/\d+)$/.test(path))) return false;
  return !/^\/(materials|users)(\/|$)/.test(path) || user.role === 'admin';
}
export function restoreEndpoint(path) {
  const match = path.match(/^\/(inbounds|outbounds|adjusts|purchases|production|products|boms|kits)\/(\d+)/);
  if (!match) return null;
  return `/api/${match[1] === 'production' ? 'work-orders' : match[1]}/${match[2]}`;
}
export const draftPrefix = (scope, instance) => `${scope}:draft:${instance}:`;
export const viewPrefix = (scope, instance) => `${scope}:view:${instance}:`;
export function openWorkspace(user) {
  const account = `erp.workspace.v2:${user?.id ?? 'anonymous'}:${user?.role ?? 'none'}`;
  let id;
  try { id = sessionStorage.getItem(account); } catch { failed(); }
  const latest = readLocal(`${account}:latest`);
  const own = id ? readLocal(`${account}:${id}`) : null;
  const source = own || (typeof latest === 'string' ? readLocal(`${account}:${latest}`) : null);
  const clone = !own;
  if (!id) id = newInstance();
  try { sessionStorage.setItem(account, id); } catch { failed(); }
  const scope = `${account}:${id}`;
  const seen = new Set();
  const tabs = source?.version === 2 && Array.isArray(source.tabs) ? source.tabs.filter(tab=>{
    if (!canRestore(tab?.pathname,user) || seen.has(tab.pathname) || typeof tab.instance !== 'string') return false;
    seen.add(tab.pathname); return true;
  }).map(tab=>{
    const instance = clone ? newInstance() : tab.instance;
    if (clone && typeof latest === 'string') {
      for(const prefixFor of [draftPrefix,viewPrefix]){
      const prefix = prefixFor(`${account}:${latest}`, tab.instance);
      try {
        const keys = Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).filter(key=>key?.startsWith(prefix));
        keys.forEach(key=>{
          const draft = readLocal(key);
          if (draft?.path === tab.pathname) writeLocal(prefixFor(scope,instance)+key.slice(prefix.length),draft);
        });
      } catch { failed(); }
      }
    }
    return {...tab,instance};
  }) : [];
  return {scope,account,tabs,active:source?.active};
}
export function saveWorkspace({scope,account}, tabs, active) {
  if (writeLocal(scope,{version:2,active,tabs:tabs.map(tab=>({
    instance:tab.instance,pathname:tab.location.pathname,search:tab.location.search,hash:tab.location.hash,scroll:tab.scroll,
  }))})) writeLocal(`${account}:latest`,scope.slice(account.length+1));
}

// Explicit allowlists are supplied by each editor; derived inventory is excluded.
export const pickFields = (value, fields) => Object.fromEntries(fields.filter(key=>value?.[key] !== undefined).map(key=>[key,value[key]]));
export function documentRevision(data) {
  const fields = ['id','status','cancelled','updatedAt','confirmedAt','inboundType','outboundType','adjustType','reason','department','expressNo','warehouseRemark','orderName','supplierName','orderDate','expectDate','remark','shipTo','smtFactory','planQty','cockpitStatus'];
  const itemFields = ['id','materialId','quantity','actualQuantity','bookQuantity','unitPrice','remark','brand','supplierName','expressNo','locationRemark','selectionMode','selectionBrand','selectionSupplier','selectionRemark','batchId','receivedQty'];
  return JSON.stringify({...pickFields(data,fields),items:(data?.items||[]).map(item=>pickFields(item,itemFields))});
}
