import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

type Kind = 'success' | 'error' | 'info';
interface ToastItem { id: number; kind: Kind; message: string; title?: string; onClick?: () => void }
interface ToastApi { success: (m: string) => void; error: (m: string) => void; notify: (title: string, message: string | null, onClick?: () => void) => void }

const Ctx = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const push = useCallback((kind: Kind, message: string, extra?: { title?: string; onClick?: () => void }) => {
    const id = nextId.current++;
    setItems((l) => [...l.filter((t) => t.message !== message), { id, kind, message, ...extra }].slice(-4));
    setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), kind === 'error' ? 6000 : kind === 'info' ? 6000 : 3500);
  }, []);
  const api = useMemo<ToastApi>(() => ({ success: (m) => push('success', m), error: (m) => push('error', m), notify: (title, m, onClick) => push('info', m ?? title, { title, onClick }) }), [push]);
  return (
    <Ctx.Provider value={api}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-[100] flex flex-col items-center gap-2 px-4">
        {items.map((t) => (
          <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex max-w-md items-start gap-3 rounded-lg px-4 py-3 text-sm font-medium text-white shadow-lg ${t.kind === 'error' ? 'bg-rose-600' : t.kind === 'info' ? 'bg-indigo-700' : 'bg-emerald-600'} ${t.onClick ? 'cursor-pointer' : ''}`}
            onClick={t.onClick ? () => { t.onClick?.(); setItems((l) => l.filter((x) => x.id !== t.id)); } : undefined}>
            <span>{t.title && <strong className="block">{t.title}</strong>}{t.message}</span>
            <button aria-label="Dismiss" onClick={(e) => { e.stopPropagation(); setItems((l) => l.filter((x) => x.id !== t.id)); }} className="ml-auto opacity-80 hover:opacity-100">✕</button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useToast(): ToastApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useToast must be used inside ToastProvider');
  return v;
}
