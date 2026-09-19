import { useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import { WorkspacePageContext } from './WorkspaceContext';
import { dataVersion, subscribeInvalidation } from './dataInvalidation';

// Only refetch invalidated, visible consumers. Never remount a page or reset its filters.
// Editors must call canApply immediately before applying async results.
export function useDataRefresh(topics, refresh, { enabled = true, protectDraft = true, scope = '' } = {}) {
  const page = useContext(WorkspacePageContext);
  const active = page?.active ?? true;
  const isDirty = () => protectDraft && [...(page?.guards?.values() || [])].some((guard) => guard());
  const dirty = isDirty();
  const version = useSyncExternalStore(subscribeInvalidation, () => dataVersion(topics));
  const topicKey = topics.join('|');
  const seen = useRef(version);
  const latest = useRef();
  latest.current = { refresh, active, enabled, isDirty };
  useEffect(() => {
    if (!active || !enabled || dirty || seen.current >= version) return undefined;
    let cancelled = false;
    const canApply = () => !cancelled && latest.current.active && latest.current.enabled && !latest.current.isDirty();
    Promise.resolve().then(() => {
      if (!canApply()) return false;
      return latest.current.refresh(canApply);
    }).then((applied) => {
      if (applied !== false && canApply()) seen.current = version;
    }).catch(() => { /* The page displays its usual request error; retry on next activation. */ });
    return () => { cancelled = true; };
  }, [version, active, enabled, dirty, scope, topicKey]);
}
