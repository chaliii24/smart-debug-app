import { Icon } from './Icons.jsx';

const ICON = {
  success: 'check',
  error: 'alertCircle',
  warning: 'alertTriangle',
  info: 'info',
};

export function Toasts({ toasts, onDismiss }) {
  if (toasts.length === 0) return null;
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.type}`}>
          <span className="toast-icon">
            <Icon name={ICON[toast.type] ?? 'info'} size={15} strokeWidth={2} />
          </span>
          <div className="toast-body">
            <strong>{toast.title}</strong>
            {toast.message ? <p>{toast.message}</p> : null}
          </div>
          <button type="button" className="icon-button toast-close" onClick={() => onDismiss(toast.id)} aria-label="Dismiss notification">
            <Icon name="x" size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
