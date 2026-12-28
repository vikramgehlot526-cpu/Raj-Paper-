import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
const androidRes = path.join(rootDir, 'android', 'app', 'src', 'main', 'res');
const manifestPath = path.join(rootDir, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
const capConfigPath = path.join(rootDir, 'capacitor.config.json');

// 1. Optional live server URL override from GitHub repo variable APP_URL
const appUrl = (process.env.APP_URL || '').trim();
if (appUrl && /^https:\/\//i.test(appUrl) && fs.existsSync(capConfigPath)) {
  const cfg = JSON.parse(fs.readFileSync(capConfigPath, 'utf8'));
  cfg.server = {
    ...(cfg.server || {}),
    url: appUrl,
    cleartext: false,
  };
  fs.writeFileSync(capConfigPath, JSON.stringify(cfg, null, 2), 'utf8');
  console.log(`Configured Capacitor server.url = ${appUrl}`);
}

// 2. Patch AndroidManifest.xml with required permissions, app name, and secure flags
if (fs.existsSync(manifestPath)) {
  let xml = fs.readFileSync(manifestPath, 'utf8');

  const permissions = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.VIBRATE',
    'android.permission.RECEIVE_BOOT_COMPLETED',
  ];

  const missing = permissions
    .filter((perm) => !xml.includes(perm))
    .map((perm) => `    <uses-permission android:name="${perm}" />`);

  if (missing.length > 0) {
    xml = xml.replace(/<application\b/, `${missing.join('\n')}\n\n    <application`);
  }

  if (xml.includes('android:usesCleartextTraffic=')) {
    xml = xml.replace(/android:usesCleartextTraffic="[^"]*"/, 'android:usesCleartextTraffic="false"');
  } else {
    xml = xml.replace(/<application\b/, '<application\n        android:usesCleartextTraffic="false"');
  }

  // Ensure notification default icon & brand color metadata
  const notifMeta = `
        <meta-data
            android:name="com.google.firebase.messaging.default_notification_icon"
            android:resource="@drawable/ic_stat_rajpaper" />
        <meta-data
            android:name="com.google.firebase.messaging.default_notification_color"
            android:resource="@color/rajpaper_brand" />`;
  if (!xml.includes('default_notification_icon')) {
    xml = xml.replace(/<\/application>/, `${notifMeta}\n    </application>`);
  }

  fs.writeFileSync(manifestPath, xml, 'utf8');
  console.log('Patched AndroidManifest.xml permissions & notification metadata.');
}

// 3. Configure brand color (#1B365D) safely without colliding with Capacitor's colors.xml
const valuesDir = path.join(androidRes, 'values');
fs.mkdirSync(valuesDir, { recursive: true });
fs.writeFileSync(
  path.join(valuesDir, 'rajpaper_colors.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="rajpaper_brand">#1B365D</color>
    <color name="rajpaper_brand_dark">#142947</color>
    <color name="rajpaper_accent">#9A4B26</color>
</resources>
`,
  'utf8'
);

const launcherBgPath = path.join(valuesDir, 'ic_launcher_background.xml');
if (fs.existsSync(launcherBgPath)) {
  const bgXml = fs
    .readFileSync(launcherBgPath, 'utf8')
    .replace(/#FFFFFF|#ffffff|#[0-9A-Fa-f]{6}/, '#1B365D');
  fs.writeFileSync(launcherBgPath, bgXml, 'utf8');
} else {
  fs.writeFileSync(
    launcherBgPath,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#1B365D</color>\n</resources>\n`,
    'utf8'
  );
}

const stringsPath = path.join(valuesDir, 'strings.xml');
if (fs.existsSync(stringsPath)) {
  let stringsXml = fs.readFileSync(stringsPath, 'utf8');
  stringsXml = stringsXml.replace(
    /<string name="app_name">.*?<\/string>/,
    '<string name="app_name">RajPaper</string>'
  );
  stringsXml = stringsXml.replace(
    /<string name="title_activity_main">.*?<\/string>/,
    '<string name="title_activity_main">RajPaper</string>'
  );
  fs.writeFileSync(stringsPath, stringsXml, 'utf8');
}

// 4. Generate crisp notification small icon (white silhouette vector)
const drawableDir = path.join(androidRes, 'drawable');
fs.mkdirSync(drawableDir, { recursive: true });
fs.writeFileSync(
  path.join(drawableDir, 'ic_stat_rajpaper.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M6,2h8l6,6v12c0,1.1 -0.9,2 -2,2H6c-1.1,0 -2,-0.9 -2,-2V4C4,2.9 4.9,2 6,2zM13,3.5V9h5.5L13,3.5zM8,13h8v1.5H8V13zM8,16h5v1.5H8V16z"/>
</vector>
`,
  'utf8'
);

// 5. Generate Android mipmap launcher icons from public/pwa-512x512.png
const srcIcon = path.join(rootDir, 'public', 'pwa-512x512.png');
const maskableIcon = path.join(rootDir, 'public', 'pwa-maskable-512x512.png');
const mipmaps = [
  ['mipmap-mdpi', 48, 108],
  ['mipmap-hdpi', 72, 162],
  ['mipmap-xhdpi', 96, 216],
  ['mipmap-xxhdpi', 144, 324],
  ['mipmap-xxxhdpi', 192, 432],
];

let hasConvert = false;
try {
  execFileSync('convert', ['-version'], { stdio: 'ignore' });
  hasConvert = true;
} catch {
  hasConvert = false;
}

if (fs.existsSync(srcIcon)) {
  for (const [folder, size, fgSize] of mipmaps) {
    const dir = path.join(androidRes, folder);
    fs.mkdirSync(dir, { recursive: true });
    if (hasConvert) {
      execFileSync('convert', [srcIcon, '-resize', `${size}x${size}`, path.join(dir, 'ic_launcher.png')]);
      execFileSync('convert', [srcIcon, '-resize', `${size}x${size}`, path.join(dir, 'ic_launcher_round.png')]);
      execFileSync('convert', [
        fs.existsSync(maskableIcon) ? maskableIcon : srcIcon,
        '-resize',
        `${fgSize}x${fgSize}`,
        path.join(dir, 'ic_launcher_foreground.png'),
      ]);
    } else {
      fs.copyFileSync(srcIcon, path.join(dir, 'ic_launcher.png'));
      fs.copyFileSync(srcIcon, path.join(dir, 'ic_launcher_round.png'));
      fs.copyFileSync(
        fs.existsSync(maskableIcon) ? maskableIcon : srcIcon,
        path.join(dir, 'ic_launcher_foreground.png')
      );
    }
  }
  console.log(`Generated Android mipmap launcher icons (ImageMagick=${hasConvert}).`);
}

// 6. Enhance MainActivity.java so PDF download links & external links open cleanly on Android
const javaRoot = path.join(rootDir, 'android', 'app', 'src', 'main', 'java');
function findMainActivity(dir) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findMainActivity(full);
      if (hit) return hit;
    } else if (entry.name === 'MainActivity.java') {
      return full;
    }
  }
  return null;
}

const mainActPath = findMainActivity(javaRoot);
if (mainActPath) {
  const pkgMatch = fs.readFileSync(mainActPath, 'utf8').match(/^package\s+([^;]+);/m);
  const pkgName = pkgMatch ? pkgMatch[1] : 'in.rajpaper.archive';
  fs.writeFileSync(
    mainActPath,
    `package ${pkgName};

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.DownloadListener;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView webView = getBridge().getWebView();
        if (webView != null) {
            WebSettings settings = webView.getSettings();
            settings.setDomStorageEnabled(true);
            settings.setJavaScriptEnabled(true);
            settings.setBuiltInZoomControls(true);
            settings.setDisplayZoomControls(false);

            webView.setDownloadListener(new DownloadListener() {
                @Override
                public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                        startActivity(intent);
                    } catch (Exception ignored) {
                        // Ignore malformed external URL
                    }
                }
            });
        }
    }
}
`,
    'utf8'
  );
  console.log(`Updated ${mainActPath} with Android PDF DownloadListener & zoom support.`);
}
