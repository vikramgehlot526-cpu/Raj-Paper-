import { Smartphone, X } from 'lucide-react';
import { useState } from 'react';
import { isNativeAndroidApp } from '../lib/native.ts';
import { usePWAInstall } from '../lib/pwa.ts';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled || isNativeAndroidApp()) return null;

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#9A4B26]/35 bg-[#9A4B26]/8 px-2.5 text-xs font-medium text-[#9A4B26] hover:bg-[#9A4B26]/15 whitespace-nowrap shrink-0"
      >
        <Smartphone className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Install App</span>
        <span className="sm:hidden">App</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#181C24]/45 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowGuide(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-lg border border-[#E3DDD3] bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-lg font-medium text-[#181C24]">
                Install RajPaper App
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-md text-[#555E6B] hover:bg-[#F2EFE9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {isIOS ? (
              <ol className="mt-3 space-y-2 text-xs leading-relaxed text-[#555E6B]">
                <li>1. Safari toolbar me <strong>Share</strong> icon tap karein.</li>
                <li>2. Neeche scroll karke <strong>Add to Home Screen</strong> chunein.</li>
                <li>3. Top-right <strong>Add</strong> dabate hi app install ho jayega.</li>
              </ol>
            ) : (
              <ol className="mt-3 space-y-2 text-xs leading-relaxed text-[#555E6B]">
                <li>1. Android Chrome me upar <strong>3 dots (⋮)</strong> menu kholein.</li>
                <li>2. <strong>Install app</strong> ya <strong>Add to Home screen</strong> tap karein.</li>
                <li>3. App home screen par icon ban kar standalone mode me khulega aur alerts notification dega.</li>
              </ol>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 h-9 w-full rounded-md bg-[#1B365D] text-xs font-medium text-white hover:bg-[#142947]"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
