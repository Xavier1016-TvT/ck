import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Form } from 'antd';

export const WorkspacePageContext = createContext(null);

export function useWorkspaceActive() {
  return useContext(WorkspacePageContext)?.active ?? true;
}

// Each page can register several independent editors (header, receipt, modal).
export function useUnsavedChanges(dirty) {
  const page = useContext(WorkspacePageContext);
  const guards = page?.guards;
  const id = useId();
  const current = useRef(dirty);
  current.current = dirty;
  useLayoutEffect(() => {
    if (!guards) return undefined;
    guards.set(id, () => current.current);
    return () => guards.delete(id);
  }, [guards, id]);
}

// Snapshot only editable data. Inventory refreshes must not dirty an order.
export function useDraftGuard({ form, values = null, ready = true, enabled = true, resetKey = '' }) {
  Form.useWatch((all) => all, { form, preserve: true });
  const snapshot = () => JSON.stringify({ form: form?.getFieldsValue(true) || {}, values });
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const [baseline, setBaseline] = useState(null);
  useEffect(() => {
    if (!ready) {
      setBaseline(null);
      return undefined;
    }
    // Allow initial setFieldsValue and controlled rows to commit first.
    const frame = requestAnimationFrame(() => setBaseline(latest.current()));
    return () => cancelAnimationFrame(frame);
  }, [ready, resetKey]);
  useUnsavedChanges(enabled && ready && baseline !== null && baseline !== snapshot());
  return () => setBaseline(latest.current());
}
