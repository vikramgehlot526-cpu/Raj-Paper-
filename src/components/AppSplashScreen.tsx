import { useEffect, useState } from 'react';

export function AppSplashScreen() {
  const [fading, setFading] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const fadeTimer = window.setTimeout(() => setFading(true), 850);
    const removeTimer = window.setTimeout(() => setDone(true), 1250);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(removeTimer);
    };
  }, []);

  if (done) return null;

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#051A4B] px-6 text-center transition-opacity duration-400 ${
        fading ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="relative flex items-center justify-center">
        <img
          src="/brand-logo.png"
          alt="RajPaper"
          className="h-32 w-32 rounded-full object-contain shadow-[0_12px_40px_rgba(0,0,0,0.45)] sm:h-36 sm:w-36"
        />
      </div>
      <div className="mt-5 h-px w-16 bg-gradient-to-r from-transparent via-[#D8B256] to-transparent" />
      <p className="mt-3 font-display text-2xl font-semibold tracking-tight text-white">
        RajPaper
      </p>
      <p className="mt-1 text-xs font-medium tracking-[0.14em] text-[#D8B256] uppercase">
        RPSC &amp; RSSB Official Papers
      </p>
    </div>
  );
}
