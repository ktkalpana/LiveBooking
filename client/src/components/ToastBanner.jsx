import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export function ToastBanner({ notice, onDismiss }) {
  if (!notice) return null;

  const variantClass =
    notice.type === 'error'
      ? 'alert-error'
      : notice.type === 'success'
        ? 'alert-success'
        : 'alert-info';

  const Icon =
    notice.type === 'error'
      ? AlertCircle
      : notice.type === 'success'
        ? CheckCircle2
        : Info;

  return (
    <div className={`alert ${variantClass}`} role="alert">
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
        <Icon size={18} style={{ flexShrink: 0 }} />
        <span>{notice.message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          style={{
            background: 'none',
            border: 'none',
            color: 'inherit',
            cursor: 'pointer',
            padding: 0,
          }}
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}
