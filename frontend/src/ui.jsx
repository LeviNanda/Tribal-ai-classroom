import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

/* ---------- Toasts ---------- */
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const idRef = useRef(0);
  const toast = useCallback((message, opts = {}) => {
    const id = ++idRef.current;
    setItems(list => [...list, { id, message, ...opts }]);
    setTimeout(() => setItems(list => list.filter(x => x.id !== id)), opts.timeout || 2500);
  }, []);
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <div className="toasts">
        {items.map(t => (
          <div className="toast" key={t.id}>
            <span>{t.message}</span>
            {t.label ? (
              <button type="button" className="toast-action" onClick={() => {
                try { t.onClick && t.onClick(); } finally { setItems(l => l.filter(x => x.id !== t.id)); }
              }}>{t.label}</button>
            ) : null}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- Confirm modal (promise based, like the old openModal) ---------- */
const ModalCtx = createContext(async () => false);
export const useConfirm = () => useContext(ModalCtx);

export function ConfirmProvider({ children }) {
  const [state, setState] = useState(null);
  const resolver = useRef(null);
  const confirm = useCallback(opts => new Promise(resolve => { resolver.current = resolve; setState(opts); }), []);
  const finish = useCallback(v => {
    setState(null);
    if (resolver.current) { resolver.current(v); resolver.current = null; }
  }, []);

  useEffect(() => {
    if (!state) return;
    const onKey = e => { if (e.key === 'Escape') finish(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [state, finish]);

  return (
    <ModalCtx.Provider value={confirm}>
      {children}
      {state ? (
        <div className="modal-wrap" onClick={e => { if (e.target === e.currentTarget) finish(false); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
            <div className="band band--thin modal-band" aria-hidden="true" />
            <div className="modal-body">
              <h3 id="modal-title">{state.title}</h3>
              <p className="sub">{state.text}</p>
              <div className="ctrls" style={{ justifyContent: 'flex-end' }}>
                <button className="btn ghost" type="button" onClick={() => finish(false)}>{state.cancelLabel || 'Cancel'}</button>
                <button className="btn red" type="button" autoFocus onClick={() => finish(true)}>{state.confirmLabel || 'Confirm'}</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </ModalCtx.Provider>
  );
}
