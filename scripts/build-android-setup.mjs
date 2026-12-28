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

  if (xml.includes('android:hardwareAccelerated=')) {
    xml = xml.replace(/android:hardwareAccelerated="[^"]*"/, 'android:hardwareAccelerated="true"');
  } else {
    xml = xml.replace(/<application\b/, '<application\n        android:hardwareAccelerated="true"');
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

// 3. Configure brand color (#051A4B matching the royal navy RP crest) safely
const valuesDir = path.join(androidRes, 'values');
fs.mkdirSync(valuesDir, { recursive: true });
fs.writeFileSync(
  path.join(valuesDir, 'rajpaper_colors.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="rajpaper_brand">#051A4B</color>
    <color name="rajpaper_brand_dark">#031030</color>
    <color name="rajpaper_accent">#D8B256</color>
</resources>
`,
  'utf8'
);

const launcherBgPath = path.join(valuesDir, 'ic_launcher_background.xml');
if (fs.existsSync(launcherBgPath)) {
  const bgXml = fs
    .readFileSync(launcherBgPath, 'utf8')
    .replace(/#FFFFFF|#ffffff|#[0-9A-Fa-f]{6}/, '#051A4B');
  fs.writeFileSync(launcherBgPath, bgXml, 'utf8');
} else {
  fs.writeFileSync(
    launcherBgPath,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#051A4B</color>\n</resources>\n`,
    'utf8'
  );
}

// Ensure Android launch splash themes use royal navy #051A4B + custom splash drawable (incl. Android 12+ v31)
const stylesPath = path.join(valuesDir, 'styles.xml');
if (fs.existsSync(stylesPath)) {
  let stylesXml = fs.readFileSync(stylesPath, 'utf8');
  if (!stylesXml.includes('name="AppTheme.NoActionBarLaunch"')) {
    stylesXml = stylesXml.replace(
      /<\/resources>/,
      `    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="android:background">@drawable/splash</item>
    </style>
</resources>`
    );
  }
  fs.writeFileSync(stylesPath, stylesXml, 'utf8');
}

const valuesV31Dir = path.join(androidRes, 'values-v31');
fs.mkdirSync(valuesV31Dir, { recursive: true });
fs.writeFileSync(
  path.join(valuesV31Dir, 'styles.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="windowSplashScreenBackground">@color/rajpaper_brand</item>
        <item name="windowSplashScreenAnimatedIcon">@mipmap/ic_launcher_foreground</item>
        <item name="windowSplashScreenIconBackgroundColor">@color/rajpaper_brand</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
    </style>
</resources>
`,
  'utf8'
);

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

let hasConvert = false;
try {
  execFileSync('convert', ['-version'], { stdio: 'ignore' });
  hasConvert = true;
} catch {
  hasConvert = false;
}

// 4. Install crisp monochrome Crown + RP silhouette icon for top Android status bar notifications
const drawableDir = path.join(androidRes, 'drawable');
fs.mkdirSync(drawableDir, { recursive: true });
// Remove legacy plain paper vector if present so ic_stat_rajpaper.png is always resolved
const legacyStatXml = path.join(drawableDir, 'ic_stat_rajpaper.xml');
if (fs.existsSync(legacyStatXml)) fs.unlinkSync(legacyStatXml);

const badgeSrc = path.join(rootDir, 'public', 'ic-badge-rp.png');
if (fs.existsSync(badgeSrc)) {
  fs.copyFileSync(badgeSrc, path.join(drawableDir, 'ic_stat_rajpaper.png'));
  const notifDensities = [
    ['drawable-mdpi', 24],
    ['drawable-hdpi', 36],
    ['drawable-xhdpi', 48],
    ['drawable-xxhdpi', 72],
    ['drawable-xxxhdpi', 96],
  ];
  for (const [folder, size] of notifDensities) {
    const dir = path.join(androidRes, folder);
    fs.mkdirSync(dir, { recursive: true });
    if (hasConvert) {
      execFileSync('convert', [badgeSrc, '-resize', `${size}x${size}`, path.join(dir, 'ic_stat_rajpaper.png')]);
    } else {
      fs.copyFileSync(badgeSrc, path.join(dir, 'ic_stat_rajpaper.png'));
    }
  }
  console.log('Generated Android status bar Crown+RP notification icons (ic_stat_rajpaper.png).');
}

// 5. Generate Android mipmap launcher icons from the custom RP crest assets
const srcIcon = path.join(rootDir, 'public', 'pwa-512x512.png');
const roundIcon = path.join(rootDir, 'public', 'brand-logo.png');
const maskableIcon = path.join(rootDir, 'public', 'pwa-maskable-512x512.png');
const mipmaps = [
  ['mipmap-mdpi', 48, 108],
  ['mipmap-hdpi', 72, 162],
  ['mipmap-xhdpi', 96, 216],
  ['mipmap-xxhdpi', 144, 324],
  ['mipmap-xxxhdpi', 192, 432],
];

if (fs.existsSync(srcIcon)) {
  for (const [folder, size, fgSize] of mipmaps) {
    const dir = path.join(androidRes, folder);
    fs.mkdirSync(dir, { recursive: true });
    if (hasConvert) {
      execFileSync('convert', [srcIcon, '-resize', `${size}x${size}`, path.join(dir, 'ic_launcher.png')]);
      execFileSync('convert', [
        fs.existsSync(roundIcon) ? roundIcon : srcIcon,
        '-resize',
        `${size}x${size}`,
        path.join(dir, 'ic_launcher_round.png'),
      ]);
      execFileSync('convert', [
        fs.existsSync(maskableIcon) ? maskableIcon : srcIcon,
        '-resize',
        `${fgSize}x${fgSize}`,
        path.join(dir, 'ic_launcher_foreground.png'),
      ]);
    } else {
      fs.copyFileSync(srcIcon, path.join(dir, 'ic_launcher.png'));
      fs.copyFileSync(fs.existsSync(roundIcon) ? roundIcon : srcIcon, path.join(dir, 'ic_launcher_round.png'));
      fs.copyFileSync(
        fs.existsSync(maskableIcon) ? maskableIcon : srcIcon,
        path.join(dir, 'ic_launcher_foreground.png')
      );
    }
  }
  console.log(`Generated Android mipmap launcher icons (ImageMagick=${hasConvert}).`);
}

// 5b. Generate native full-screen Splash Screens (royal navy #051A4B + centered RP crest)
const bundledSplash = path.join(rootDir, 'public', 'splash.png');
const splashLogo = fs.existsSync(roundIcon) ? roundIcon : srcIcon;
if (fs.existsSync(splashLogo) && hasConvert) {
  const buildSplash = (outFile, width, height, logoSize) => {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    execFileSync('convert', [
      '-size', `${width}x${height}`, 'xc:#051A4B',
      '(', splashLogo, '-resize', `${logoSize}x${logoSize}`, ')',
      '-gravity', 'center', '-composite',
      outFile,
    ]);
  };

  buildSplash(path.join(drawableDir, 'splash.png'), 1080, 1920, 460);
  const portSpecs = [
    ['drawable-port-mdpi', 320, 480, 160],
    ['drawable-port-hdpi', 480, 800, 230],
    ['drawable-port-xhdpi', 720, 1280, 320],
    ['drawable-port-xxhdpi', 960, 1600, 420],
    ['drawable-port-xxxhdpi', 1280, 1920, 500],
  ];
  for (const [folder, w, h, s] of portSpecs) {
    buildSplash(path.join(androidRes, folder, 'splash.png'), w, h, s);
  }
  const landSpecs = [
    ['drawable-land-mdpi', 480, 320, 150],
    ['drawable-land-hdpi', 800, 480, 220],
    ['drawable-land-xhdpi', 1280, 720, 300],
    ['drawable-land-xxhdpi', 1600, 960, 380],
    ['drawable-land-xxxhdpi', 1920, 1280, 460],
  ];
  for (const [folder, w, h, s] of landSpecs) {
    buildSplash(path.join(androidRes, folder, 'splash.png'), w, h, s);
  }
  console.log('Generated Android portrait & landscape splash screens with custom RP crest.');
} else if (fs.existsSync(bundledSplash)) {
  fs.copyFileSync(bundledSplash, path.join(drawableDir, 'splash.png'));
  for (const folder of [
    'drawable-port-mdpi',
    'drawable-port-hdpi',
    'drawable-port-xhdpi',
    'drawable-port-xxhdpi',
    'drawable-port-xxxhdpi',
  ]) {
    const dir = path.join(androidRes, folder);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(bundledSplash, path.join(dir, 'splash.png'));
  }
  console.log('Copied bundled splash.png to Android splash drawables.');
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
import android.view.View;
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
            webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
            WebSettings settings = webView.getSettings();
            settings.setDomStorageEnabled(true);
            settings.setJavaScriptEnabled(true);
            settings.setCacheMode(WebSettings.LOAD_DEFAULT);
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
