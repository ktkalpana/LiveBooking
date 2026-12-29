import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';

function formatRemaining(secondsLeft) {
  const safe = Math.max(0, Math.floor(secondsLeft));
  const mins = String(Math.floor(safe / 60)).padStart(2, '0');
  const secs = String(safe % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function HoldTimerBar({ earliestExpiresAt, onExpired }) {
  const [secondsLeft, setSecondsLeft] = useState(() => {
    if (!earliestExpiresAt) return 0;
    return Math.max(0, Math.ceil((new Date(earliestExpiresAt).getTime() - Date.now()) / 1000));
  });

  useEffect(() => {
    if (!earliestExpiresAt) return undefined;

    let notified = false;
    const update = () => {
      const remaining = Math.ceil((new Date(earliestExpiresAt).getTime() - Date.now()) / 1000);
      if (remaining <= 0) {
        setSecondsLeft(0);
        if (!notified) {
          notified = true;
          onExpired?.();
        }
      } else {
        setSecondsLeft(remaining);
      }
    };

    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [earliestExpiresAt, onExpired]);

  if (!earliestExpiresAt) return null;

  return (
    <div className="timer-banner" aria-live="polite">
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.88rem' }}>
        <Clock size={16} />
        Hold expires in
      </span>
      <span className="mono" style={{ fontWeight: 700, fontSize: '1rem' }}>
        {formatRemaining(secondsLeft)}
      </span>
    </div>
  );
}
