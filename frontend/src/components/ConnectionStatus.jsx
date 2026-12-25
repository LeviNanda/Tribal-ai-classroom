import React, { useEffect, useState } from 'react';

/** Small offline banner: the app shell is cached, live data still needs a connection. */
export default function ConnectionStatus() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  if (online) return null;
  return (
    <div className="toast" style={{ bottom: 70 }} role="status" aria-live="polite">
      You are offline. Pages you already opened stay available; new lessons and uploads need a connection.
    </div>
  );
}
