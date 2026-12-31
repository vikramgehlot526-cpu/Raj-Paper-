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

  if (!xml.includes('android:networkSecurityConfig=')) {
    xml = xml.replace(
      /<application\b/,
      '<application\n        android:networkSecurityConfig="@xml/network_security_config"'
    );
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

// 2b. Bundle verified official CA certificates for *.rajasthan.gov.in (RPSC/RSSB)
//     Root: DigiCert TLS RSA4096 Root G5 | Intermediate: RapidSSL G5 TLS RSA4096 SHA384 2022 CA1
const rawDir = path.join(androidRes, 'raw');
fs.mkdirSync(rawDir, { recursive: true });
const bundledCertMap = [
  ['digicert_tls_rsa4096_root_g5.pem', 'digicert_root_g5.pem'],
  ['rapidssl_g5_tls_rsa4096_sha384_2022_ca1.pem', 'rapidssl_g5_ca1.pem'],
];
let copiedCertCount = 0;
for (const [srcName, dstName] of bundledCertMap) {
  const srcPath = path.join(rootDir, 'scripts', 'certs', srcName);
  if (fs.existsSync(srcPath)) {
    fs.copyFileSync(srcPath, path.join(rawDir, dstName));
    copiedCertCount++;
  }
}
console.log(`Bundled ${copiedCertCount} verified DigiCert/RapidSSL G5 CA certificates into res/raw/.`);

// 2c. Write network_security_config.xml: keep cleartext OFF globally, trust verified DigiCert G5 chain for rajasthan.gov.in, permit public CA AIA cert fetches
const xmlDir = path.join(androidRes, 'xml');
fs.mkdirSync(xmlDir, { recursive: true });
fs.writeFileSync(
  path.join(xmlDir, 'network_security_config.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
    <!-- Official Rajasthan board portals (*.rajasthan.gov.in): system roots + verified DigiCert G5 / RapidSSL G5 chain -->
    <domain-config cleartextTrafficPermitted="false">
        <domain includeSubdomains="true">rajasthan.gov.in</domain>
        <trust-anchors>
            <certificates src="system" />
            <certificates src="@raw/digicert_root_g5" />
            <certificates src="@raw/rapidssl_g5_ca1" />
        </trust-anchors>
    </domain-config>
    <!-- Public CA AIA intermediate certificate distribution endpoints (public .crt/.cer/.p7c only, validated via PKIX to trusted root) -->
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="true">sectigo.com</domain>
        <domain includeSubdomains="true">comodoca.com</domain>
        <domain includeSubdomains="true">digicert.com</domain>
        <domain includeSubdomains="true">globalsign.com</domain>
        <domain includeSubdomains="true">entrust.net</domain>
        <domain includeSubdomains="true">geotrust.com</domain>
        <domain includeSubdomains="true">certum.pl</domain>
        <domain includeSubdomains="true">lencr.org</domain>
        <domain includeSubdomains="true">emudhra.com</domain>
        <domain includeSubdomains="true">esigner.in</domain>
        <domain includeSubdomains="true">cca.gov.in</domain>
        <domain includeSubdomains="true">nic.in</domain>
        <domain includeSubdomains="true">pki.goog</domain>
        <domain includeSubdomains="true">usertrust.com</domain>
        <domain includeSubdomains="true">trust-provider.com</domain>
    </domain-config>
</network-security-config>
`,
  'utf8'
);
console.log('Generated res/xml/network_security_config.xml with DigiCert G5 anchors for rajasthan.gov.in.');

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

// 6. Generate MainActivity.java with native in-app PDF streaming downloader, offline vault & Android PdfRenderer
//    So every official PDF downloads, saves, and opens 100% INSIDE RajPaper.apk with zero hangs & zero external browser jumps.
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

  // Ensure optional legacy storage permission for saving Downloads copy on Android 6-9 (API <= 28)
  if (fs.existsSync(manifestPath)) {
    let mXml = fs.readFileSync(manifestPath, 'utf8');
    if (!mXml.includes('WRITE_EXTERNAL_STORAGE')) {
      mXml = mXml.replace(
        /<application\b/,
        '    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />\n\n    <application'
      );
      fs.writeFileSync(manifestPath, mXml, 'utf8');
    }
  }

  const mainActivitySource = `package __PKG_NAME__;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.LruCache;
import android.view.View;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.CertPathBuilder;
import java.security.cert.CertStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.CollectionCertStoreParameters;
import java.security.cert.PKIXBuilderParameters;
import java.security.cert.TrustAnchor;
import java.security.cert.X509CertSelector;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import java.util.zip.InflaterInputStream;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private RajPaperPdfEngine pdfEngine;
    private WebView appWebView;
    private OnBackPressedCallback backCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        appWebView = getBridge().getWebView();
        pdfEngine = new RajPaperPdfEngine(getApplicationContext(), appWebView);

        if (appWebView != null) {
            appWebView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            appWebView.setOverScrollMode(View.OVER_SCROLL_NEVER);
            WebSettings settings = appWebView.getSettings();
            settings.setDomStorageEnabled(true);
            settings.setJavaScriptEnabled(true);
            settings.setCacheMode(WebSettings.LOAD_DEFAULT);
            settings.setBuiltInZoomControls(true);
            settings.setDisplayZoomControls(false);

            appWebView.addJavascriptInterface(pdfEngine, "RajPaperNative");

            appWebView.setWebViewClient(new BridgeWebViewClient(getBridge()) {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    if (request != null && request.getUrl() != null) {
                        Uri uri = request.getUrl();
                        String host = uri.getHost();
                        String path = uri.getPath();
                        if (("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host)) && path != null && path.startsWith("/__rp_pdf/")) {
                            return pdfEngine.intercept(uri);
                        }
                    }
                    return super.shouldInterceptRequest(view, request);
                }
            });

            // Also intercept /__rp_pdf/* if an older cached Service Worker forwards the request (Android 7+)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                try {
                    ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
                        @Override
                        public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                            if (request != null && request.getUrl() != null) {
                                Uri uri = request.getUrl();
                                String host = uri.getHost();
                                String path = uri.getPath();
                                if (("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host)) && path != null && path.startsWith("/__rp_pdf/")) {
                                    return pdfEngine.intercept(uri);
                                }
                            }
                            return null;
                        }
                    });
                } catch (Exception ignored) {}
            }

            // Keep every PDF download INSIDE RajPaper.apk instead of opening Chrome/Brave
            appWebView.setDownloadListener(new DownloadListener() {
                @Override
                public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                    if (url == null) return;
                    final String safeJsUrl = JSONObject.quote(url);
                    appWebView.post(new Runnable() {
                        @Override
                        public void run() {
                            appWebView.evaluateJavascript(
                                "if(window.__rpTriggerInAppPdf){window.__rpTriggerInAppPdf(" + safeJsUrl + ");}",
                                null
                            );
                        }
                    });
                }
            });
        }

        // Handle Android hardware / gesture back button to close in-app PDF viewer or drawers first
        backCallback = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (appWebView == null) {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                    return;
                }
                appWebView.evaluateJavascript(
                    "(function(){return window.__rpHandleBack ? !!window.__rpHandleBack() : false;})()",
                    value -> {
                        if (!"true".equals(value)) {
                            setEnabled(false);
                            getOnBackPressedDispatcher().onBackPressed();
                            setEnabled(true);
                        }
                    }
                );
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backCallback);
    }

    @Override
    public void onDestroy() {
        if (pdfEngine != null) {
            pdfEngine.close();
        }
        super.onDestroy();
    }

    static class RajPaperPdfEngine {
        private static final String MOBILE_UA =
            "Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";

        private static final String MIRROR_REPO = "__MIRROR_REPO__";
        private static final String RSSB_MIRROR_TAG = "pdf-mirror-rssb";

        private static final Set<String> ALLOWED_HOSTS = new HashSet<>();
        static {
            ALLOWED_HOSTS.add("rpsc.rajasthan.gov.in");
            ALLOWED_HOSTS.add("rssb.rajasthan.gov.in");
            ALLOWED_HOSTS.add("rsmssb.rajasthan.gov.in");
            ALLOWED_HOSTS.add("www.educationindialive.com");
            ALLOWED_HOSTS.add("github.com");
            ALLOWED_HOSTS.add("objects.githubusercontent.com");
            ALLOWED_HOSTS.add("release-assets.githubusercontent.com");
        }

        private final Context context;
        private final WebView webView;
        private final File storeDir;
        private final File indexFile;
        private final ExecutorService executor = Executors.newFixedThreadPool(2);
        private final ExecutorService renderExecutor = Executors.newSingleThreadExecutor();
        private final ConcurrentHashMap<String, AtomicBoolean> activeDownloads = new ConcurrentHashMap<>();
        private final Object indexLock = new Object();
        private final Object pdfLock = new Object();
        private final LruCache<String, byte[]> pageCache;
        private final ConcurrentHashMap<String, List<X509Certificate>> aiaCertCache = new ConcurrentHashMap<>();
        private final SSLSocketFactory aiaSocketFactory;

        private String currentHash = null;
        private ParcelFileDescriptor currentFd = null;
        private PdfRenderer currentRenderer = null;

        private static final long MAX_TEMP_CACHE_BYTES = 24L * 1024L * 1024L;
        private static final int MAX_TEMP_FILES = 2;

        RajPaperPdfEngine(Context context, WebView webView) {
            this.context = context;
            this.webView = webView;
            // Remove legacy permanent storage folder from older APK versions so phone storage is freed immediately
            try {
                File legacyDir = new File(context.getFilesDir(), "rajpaper_pdfs");
                if (legacyDir.exists()) {
                    deleteDirRecursive(legacyDir);
                }
            } catch (Exception ignored) {}

            // Use volatile app cacheDir only — never fills permanent Android/phone storage
            this.storeDir = new File(context.getCacheDir(), "rajpaper_temp_pdf");
            if (!this.storeDir.exists()) {
                this.storeDir.mkdirs();
            }
            this.indexFile = new File(this.storeDir, "index.json");
            // 12 MB LRU in-memory rendered-page cache so scrolling back & forth is 0ms instant
            this.pageCache = new LruCache<String, byte[]>(12 * 1024 * 1024) {
                @Override
                protected int sizeOf(String key, byte[] value) {
                    return value == null ? 0 : value.length;
                }
            };
            this.aiaSocketFactory = buildAiaSocketFactory();
            pruneTempCache(null);
        }

        private void deleteDirRecursive(File target) {
            if (target == null || !target.exists()) return;
            if (target.isDirectory()) {
                File[] children = target.listFiles();
                if (children != null) {
                    for (File child : children) {
                        deleteDirRecursive(child);
                    }
                }
            }
            target.delete();
        }

        private void pruneTempCache(String keepHash) {
            try {
                File[] files = storeDir.listFiles();
                if (files == null) return;
                List<File> pdfs = new ArrayList<>();
                for (File f : files) {
                    String name = f.getName();
                    if (name.endsWith(".pdf.tmp") && (System.currentTimeMillis() - f.lastModified() > 120000L)) {
                        f.delete();
                    } else if (name.endsWith(".pdf")) {
                        pdfs.add(f);
                    }
                }
                // Sort oldest first so we evict oldest temp PDFs first
                java.util.Collections.sort(pdfs, new java.util.Comparator<File>() {
                    @Override
                    public int compare(File a, File b) {
                        return Long.compare(a.lastModified(), b.lastModified());
                    }
                });
                long total = 0;
                for (File f : pdfs) total += f.length();
                int count = pdfs.size();
                for (File f : pdfs) {
                    if (count <= MAX_TEMP_FILES && total <= MAX_TEMP_CACHE_BYTES) break;
                    String fn = f.getName();
                    if (keepHash != null && fn.equals(keepHash + ".pdf")) continue;
                    String fHash = fn.endsWith(".pdf") ? fn.substring(0, fn.length() - 4) : fn;
                    synchronized (pdfLock) {
                        if (fHash.equals(currentHash)) continue;
                    }
                    long sz = f.length();
                    if (f.delete()) {
                        total -= sz;
                        count--;
                    }
                }
            } catch (Exception ignored) {}
        }

        private static final String[] BUNDLED_RAW_CERTS = new String[] {
            "digicert_root_g5",
            "rapidssl_g5_ca1"
        };

        private boolean isSelfSignedCert(X509Certificate cert) {
            try {
                if (!cert.getSubjectX500Principal().equals(cert.getIssuerX500Principal())) {
                    return false;
                }
                cert.verify(cert.getPublicKey());
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        private List<X509Certificate> loadBundledRawCerts() {
            List<X509Certificate> out = new ArrayList<>();
            try {
                CertificateFactory cf = CertificateFactory.getInstance("X.509");
                for (String rawName : BUNDLED_RAW_CERTS) {
                    int resId = context.getResources().getIdentifier(rawName, "raw", context.getPackageName());
                    if (resId == 0) continue;
                    try (InputStream is = context.getResources().openRawResource(resId)) {
                        Collection<? extends Certificate> parsed = cf.generateCertificates(is);
                        for (Certificate pc : parsed) {
                            if (pc instanceof X509Certificate) {
                                out.add((X509Certificate) pc);
                            }
                        }
                    } catch (Exception ignored) {
                        // Continue loading remaining bundled certificates
                    }
                }
            } catch (Exception ignored) {}
            return out;
        }

        private void verifyChainWithPkix(
            X509Certificate[] chain,
            Set<TrustAnchor> anchors,
            List<X509Certificate> intermediates
        ) throws Exception {
            List<Certificate> all = new ArrayList<>();
            for (X509Certificate c : chain) all.add(c);
            all.addAll(intermediates);
            X509CertSelector selector = new X509CertSelector();
            selector.setCertificate(chain[0]);
            PKIXBuilderParameters params = new PKIXBuilderParameters(anchors, selector);
            params.setRevocationEnabled(false);
            CertStore store = CertStore.getInstance("Collection", new CollectionCertStoreParameters(all));
            params.addCertStore(store);
            CertPathBuilder.getInstance("PKIX").build(params);
        }

        private String extractCommonName(X509Certificate cert) {
            try {
                String dn = cert.getIssuerX500Principal().getName();
                int idx = dn.indexOf("CN=");
                if (idx < 0) return dn;
                String tail = dn.substring(idx + 3);
                int comma = tail.indexOf(',');
                return comma > 0 ? tail.substring(0, comma).trim() : tail.trim();
            } catch (Exception e) {
                return "unknown CA";
            }
        }

        private SSLSocketFactory buildAiaSocketFactory() {
            try {
                TrustManagerFactory tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
                tmf.init((KeyStore) null);
                X509TrustManager sysTm = null;
                for (TrustManager tm : tmf.getTrustManagers()) {
                    if (tm instanceof X509TrustManager) {
                        sysTm = (X509TrustManager) tm;
                        break;
                    }
                }
                if (sysTm == null) return null;
                final X509TrustManager defaultTm = sysTm;
                final Set<TrustAnchor> allAnchors = new HashSet<>();
                final List<X509Certificate> acceptedList = new ArrayList<>();
                for (X509Certificate root : defaultTm.getAcceptedIssuers()) {
                    allAnchors.add(new TrustAnchor(root, null));
                    acceptedList.add(root);
                }

                // Load verified DigiCert TLS RSA4096 Root G5 + RapidSSL G5 CA1 bundled in res/raw/
                final List<X509Certificate> bundledIntermediates = new ArrayList<>();
                for (X509Certificate bundled : loadBundledRawCerts()) {
                    if (isSelfSignedCert(bundled)) {
                        allAnchors.add(new TrustAnchor(bundled, null));
                        acceptedList.add(bundled);
                    } else {
                        bundledIntermediates.add(bundled);
                    }
                }
                final X509Certificate[] acceptedArr = acceptedList.toArray(new X509Certificate[0]);

                X509TrustManager aiaTm = new X509TrustManager() {
                    @Override
                    public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                        defaultTm.checkClientTrusted(chain, authType);
                    }

                    @Override
                    public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                        // 1) Fast path: system trust store accepts chain directly
                        try {
                            defaultTm.checkServerTrusted(chain, authType);
                            return;
                        } catch (CertificateException initialErr) {
                            if (chain == null || chain.length == 0 || allAnchors.isEmpty()) {
                                throw initialErr;
                            }
                            // 2) Instant offline path: verify against system roots + bundled DigiCert G5 root & RapidSSL G5 intermediate
                            Exception bundledErr = null;
                            try {
                                verifyChainWithPkix(chain, allAnchors, bundledIntermediates);
                                return;
                            } catch (Exception e) {
                                bundledErr = e;
                            }
                            // 3) Dynamic AIA fallback if server rotates to a new intermediate CA
                            try {
                                List<X509Certificate> extras = fetchAiaIntermediates(chain);
                                if (!extras.isEmpty()) {
                                    List<X509Certificate> combined = new ArrayList<>(bundledIntermediates);
                                    combined.addAll(extras);
                                    verifyChainWithPkix(chain, allAnchors, combined);
                                    return;
                                }
                            } catch (Exception aiaErr) {
                                String detail = "CA: " + extractCommonName(chain[0]);
                                if (aiaErr.getMessage() != null && !aiaErr.getMessage().isEmpty()) {
                                    detail = detail + " | " + aiaErr.getMessage();
                                }
                                throw new CertificateException("SSL chain verify failed (" + detail + ")", aiaErr);
                            }
                            String fallbackDetail = "CA: " + extractCommonName(chain[0]);
                            if (bundledErr != null && bundledErr.getMessage() != null && !bundledErr.getMessage().isEmpty()) {
                                fallbackDetail = fallbackDetail + " | " + bundledErr.getMessage();
                            }
                            throw new CertificateException("SSL chain verify failed (" + fallbackDetail + ")", bundledErr != null ? bundledErr : initialErr);
                        }
                    }

                    @Override
                    public X509Certificate[] getAcceptedIssuers() {
                        return acceptedArr;
                    }
                };

                SSLContext ctx = SSLContext.getInstance("TLS");
                ctx.init(null, new TrustManager[]{aiaTm}, null);
                return ctx.getSocketFactory();
            } catch (Exception e) {
                return null;
            }
        }

        private List<X509Certificate> fetchAiaIntermediates(X509Certificate[] chain) {
            List<X509Certificate> collected = new ArrayList<>();
            Set<String> visitedUrls = new HashSet<>();
            List<X509Certificate> queue = new ArrayList<>();
            for (X509Certificate c : chain) queue.add(c);

            Pattern urlPat = Pattern.compile("https?://[A-Za-z0-9._~:/?#@!$&'()*+,;=%-]+");
            int idx = 0;
            int maxHops = 4;
            while (idx < queue.size() && maxHops > 0) {
                X509Certificate current = queue.get(idx++);
                byte[] ext = current.getExtensionValue("1.3.6.1.5.5.7.1.1");
                if (ext == null || ext.length == 0) continue;
                String ascii = new String(ext, StandardCharsets.ISO_8859_1);
                Matcher m = urlPat.matcher(ascii);
                while (m.find() && maxHops > 0) {
                    String candidateUrl = m.group();
                    String low = candidateUrl.toLowerCase();
                    if (!low.endsWith(".crt") && !low.endsWith(".cer") && !low.endsWith(".p7c") &&
                        !low.endsWith(".der") && !low.endsWith(".pem") && !low.contains("/ca") && !low.contains("cert")) {
                        continue;
                    }
                    if (!visitedUrls.add(candidateUrl)) continue;
                    maxHops--;

                    List<X509Certificate> cached = aiaCertCache.get(candidateUrl);
                    if (cached != null) {
                        for (X509Certificate cc : cached) {
                            collected.add(cc);
                            queue.add(cc);
                        }
                        continue;
                    }

                    HttpURLConnection cConn = null;
                    try {
                        cConn = (HttpURLConnection) new URL(candidateUrl).openConnection();
                        cConn.setConnectTimeout(6000);
                        cConn.setReadTimeout(8000);
                        cConn.setInstanceFollowRedirects(true);
                        int code = cConn.getResponseCode();
                        if (code >= 200 && code < 300) {
                            try (InputStream cin = new BufferedInputStream(cConn.getInputStream())) {
                                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                                byte[] buf = new byte[4096];
                                int n;
                                int total = 0;
                                while ((n = cin.read(buf)) != -1 && total < 262144) {
                                    bos.write(buf, 0, n);
                                    total += n;
                                }
                                CertificateFactory cf = CertificateFactory.getInstance("X.509");
                                Collection<? extends Certificate> parsed = cf.generateCertificates(new ByteArrayInputStream(bos.toByteArray()));
                                List<X509Certificate> batch = new ArrayList<>();
                                for (Certificate pc : parsed) {
                                    if (pc instanceof X509Certificate) {
                                        X509Certificate xc = (X509Certificate) pc;
                                        batch.add(xc);
                                        collected.add(xc);
                                        queue.add(xc);
                                    }
                                }
                                if (!batch.isEmpty()) {
                                    aiaCertCache.put(candidateUrl, batch);
                                }
                            }
                        }
                    } catch (Exception ignored) {
                        // Try next caIssuers URL if any
                    } finally {
                        if (cConn != null) cConn.disconnect();
                    }
                }
            }
            return collected;
        }

        private static class PdfCandidate {
            final String url;
            final String referer;
            final boolean isMirror;
            PdfCandidate(String url, String referer, boolean isMirror) {
                this.url = url;
                this.referer = referer;
                this.isMirror = isMirror;
            }
        }

        private void addUniqueCandidate(List<PdfCandidate> list, String candidateUrl, String referer, boolean isMirror) {
            if (candidateUrl == null || candidateUrl.isEmpty()) return;
            for (PdfCandidate existing : list) {
                if (existing.url.equals(candidateUrl) &&
                    ((existing.referer == null && referer == null) ||
                     (existing.referer != null && existing.referer.equals(referer)))) {
                    return;
                }
            }
            list.add(new PdfCandidate(candidateUrl, referer, isMirror));
        }

        private List<PdfCandidate> buildCandidateRequests(String normUrl) {
            List<PdfCandidate> list = new ArrayList<>();
            try {
                URL u = new URL(normUrl);
                String host = u.getHost().toLowerCase();
                String path = u.getPath();
                String proto = u.getProtocol();
                String fileName = "";
                int lastSlash = path.lastIndexOf('/');
                if (lastSlash >= 0 && lastSlash < path.length() - 1) {
                    fileName = path.substring(lastSlash + 1);
                }

                boolean isRssb = "rssb.rajasthan.gov.in".equals(host) || "rsmssb.rajasthan.gov.in".equals(host);

                // For RSSB: check fast 24x7 GitHub Releases CDN mirror FIRST (works even if RSSB server is down!)
                // If not yet uploaded, GitHub replies 404 in ~150ms and seamlessly falls back to official server.
                if (isRssb && !fileName.isEmpty() && fileName.matches("^[a-zA-Z0-9._-]+\\\\.pdf$") &&
                    MIRROR_REPO != null && !MIRROR_REPO.isEmpty() && !MIRROR_REPO.contains("__")) {
                    String mirrorUrl = "https://github.com/" + MIRROR_REPO + "/releases/download/" + RSSB_MIRROR_TAG + "/" + fileName;
                    addUniqueCandidate(list, mirrorUrl, null, true);
                }

                // Official exact URL with NO Referer (matches opening directly in Chrome/Brave)
                addUniqueCandidate(list, normUrl, null, false);

                if (isRssb) {
                    // Only migrate legacy rsmssb -> active rssb; NEVER fall back from rssb -> dead rsmssb IP
                    String activeHost = "rssb.rajasthan.gov.in";
                    String activeUrl = "rsmssb.rajasthan.gov.in".equals(host)
                        ? replaceHostPrefix(normUrl, host, activeHost)
                        : normUrl;
                    String rssbRef = proto + "://" + activeHost + "/oldpapers";

                    if (!activeUrl.equals(normUrl)) {
                        addUniqueCandidate(list, activeUrl, null, false);
                    }
                    // Retry exact URL with RSSB Referer (in case WAF/hotlink filter requires it)
                    addUniqueCandidate(list, activeUrl, rssbRef, false);

                    // RSSB Laravel double-slash path used directly by rajcalendar.in (/storage/questionpaper_item//file.pdf)
                    if (path.contains("/storage/questionpaper_item/") && !path.contains("//")) {
                        String dbl = path.replace("/storage/questionpaper_item/", "/storage/questionpaper_item//");
                        addUniqueCandidate(list, proto + "://" + activeHost + dbl, rssbRef, false);
                    }
                    if (path.contains("/storage/answerkey_item/") && !path.contains("//")) {
                        String dbl = path.replace("/storage/answerkey_item/", "/storage/answerkey_item//");
                        addUniqueCandidate(list, proto + "://" + activeHost + dbl, rssbRef, false);
                    }

                    // Alternate official same-host RSSB folders only (fast, no DNS timeout!)
                    if (!fileName.isEmpty()) {
                        addUniqueCandidate(list, proto + "://" + activeHost + "/Static/files/" + fileName, null, false);
                        addUniqueCandidate(list, proto + "://" + activeHost + "/storage/files/" + fileName, rssbRef, false);
                        if (path.contains("/questionpaper_item/")) {
                            addUniqueCandidate(list, proto + "://" + activeHost + "/storage/answerkey_item/" + fileName, rssbRef, false);
                            addUniqueCandidate(list, proto + "://" + activeHost + "/storage/questionpaper/" + fileName, rssbRef, false);
                        } else if (path.contains("/answerkey_item/")) {
                            addUniqueCandidate(list, proto + "://" + activeHost + "/storage/questionpaper_item/" + fileName, rssbRef, false);
                            addUniqueCandidate(list, proto + "://" + activeHost + "/storage/answerkey/" + fileName, rssbRef, false);
                        }
                    }
                }
            } catch (Exception ignored) {
                addUniqueCandidate(list, normUrl, null, false);
            }
            return list;
        }

        private String replaceHostPrefix(String url, String oldHost, String newHost) {
            int idx = url.toLowerCase().indexOf("://" + oldHost);
            if (idx < 0) return url;
            return url.substring(0, idx + 3) + newHost + url.substring(idx + 3 + oldHost.length());
        }

        private int extractHttpCode(Exception e) {
            if (e == null || e.getMessage() == null) return 0;
            String m = e.getMessage();
            int idx = m.indexOf("HTTP ");
            if (idx < 0) return 0;
            StringBuilder digits = new StringBuilder();
            for (int i = idx + 5; i < m.length() && i < idx + 8; i++) {
                char c = m.charAt(i);
                if (c >= '0' && c <= '9') digits.append(c);
                else break;
            }
            try { return digits.length() == 3 ? Integer.parseInt(digits.toString()) : 0; }
            catch (Exception ignored) { return 0; }
        }

        private String friendlyError(Exception e, String host, String fileName) {
            if (e == null) return "Server abhi busy hai. Retry karein.";
            String msg = e.getMessage() != null ? e.getMessage() : "";
            String low = msg.toLowerCase();
            String fileHint = (fileName != null && !fileName.isEmpty()) ? " (" + fileName + ")" : "";
            if (low.contains("http 404")) {
                return "Ye PDF" + fileHint + " official " + host + " server par move ya remove ho chuki hai (HTTP 404). In-App Browser ya RSSB Official Portal check karein.";
            }
            if (low.contains("http 403")) {
                return host + " ne direct PDF access block kiya (HTTP 403). Open in In-App Browser tap karein.";
            }
            if (e instanceof SSLHandshakeException || low.contains("certpath") || low.contains("trust anchor") || low.contains("ssl")) {
                String caHint = "";
                int caIdx = msg.indexOf("CA: ");
                if (caIdx >= 0) {
                    int end = msg.indexOf(" | ", caIdx);
                    if (end < 0) end = msg.indexOf(")", caIdx);
                    if (end < 0) end = msg.length();
                    caHint = " [" + msg.substring(caIdx, Math.min(end, caIdx + 48)).trim() + "]";
                }
                return host + " SSL verify fail hua" + caHint + ". Retry karein ya updated APK install karein.";
            }
            if (e instanceof SocketTimeoutException || low.contains("failed to connect") || low.contains("timed out") || low.contains("timeout")) {
                return host + " server abhi slow/unreachable hai. Retry ya In-App Browser try karein.";
            }
            if (low.contains("unknownhost") || low.contains("unable to resolve host")) {
                return host + " resolve nahi ho paya. Internet/DNS check karein ya Retry karein.";
            }
            return msg.isEmpty() ? "PDF load nahi ho paya. Retry karein." : msg;
        }

        private boolean isAllowedUrl(String rawUrl) {
            try {
                URL u = new URL(rawUrl);
                String proto = u.getProtocol().toLowerCase();
                String host = u.getHost().toLowerCase();
                return ("https".equals(proto) || "http".equals(proto)) && ALLOWED_HOSTS.contains(host);
            } catch (Exception e) {
                return false;
            }
        }

        private String normalizeUrl(String rawUrl) {
            try {
                URL u = new URL(rawUrl.trim());
                return u.toURI().toASCIIString();
            } catch (Exception e) {
                return rawUrl == null ? "" : rawUrl.trim();
            }
        }

        private String sha256(String value) {
            try {
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                byte[] hash = md.digest(value.getBytes(StandardCharsets.UTF_8));
                StringBuilder sb = new StringBuilder(hash.length * 2);
                for (byte b : hash) {
                    sb.append(String.format("%02x", b));
                }
                return sb.toString().substring(0, 32);
            } catch (Exception e) {
                return String.valueOf(Math.abs(value.hashCode()));
            }
        }

        private File pdfFileForUrl(String url) {
            return new File(storeDir, sha256(normalizeUrl(url)) + ".pdf");
        }

        private JSONObject readIndexLocked() {
            if (!indexFile.exists()) return new JSONObject();
            try (FileInputStream fis = new FileInputStream(indexFile)) {
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = fis.read(buf)) != -1) {
                    bos.write(buf, 0, n);
                }
                String raw = bos.toString("UTF-8");
                if (raw.trim().isEmpty()) return new JSONObject();
                return new JSONObject(raw);
            } catch (Exception e) {
                return new JSONObject();
            }
        }

        private void writeIndexLocked(JSONObject obj) {
            File tmp = new File(storeDir, "index.json.tmp");
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                fos.write(obj.toString().getBytes(StandardCharsets.UTF_8));
                fos.getFD().sync();
            } catch (Exception ignored) {
                return;
            }
            if (indexFile.exists()) indexFile.delete();
            tmp.renameTo(indexFile);
        }

        private void saveMeta(String url, String hash, String title, String board, String docKind, String paperCode, int year, long sizeBytes, int pageCount) {
            synchronized (indexLock) {
                JSONObject idx = readIndexLocked();
                try {
                    JSONObject item = new JSONObject();
                    item.put("url", url);
                    item.put("hash", hash);
                    item.put("title", title == null ? "Official PDF" : title);
                    item.put("board", board == null ? "RPSC" : board);
                    item.put("docKind", docKind == null ? "qp" : docKind);
                    item.put("paperCode", paperCode == null ? "" : paperCode);
                    item.put("year", year);
                    item.put("sizeBytes", sizeBytes);
                    item.put("pageCount", pageCount);
                    item.put("savedAt", System.currentTimeMillis());
                    idx.put(hash, item);
                    writeIndexLocked(idx);
                } catch (Exception ignored) {}
            }
        }

        private void emitProgress(final String url, final String status, final int percent, final long loaded, final long total, final String error) {
            if (webView == null) return;
            try {
                JSONObject payload = new JSONObject();
                payload.put("url", url);
                payload.put("status", status);
                payload.put("percent", percent);
                payload.put("loaded", loaded);
                payload.put("total", total);
                if (error != null) payload.put("error", error);
                final String js = "if(window.__rpDownloadEvent){window.__rpDownloadEvent(" + payload.toString() + ");}";
                webView.post(new Runnable() {
                    @Override
                    public void run() {
                        webView.evaluateJavascript(js, null);
                    }
                });
            } catch (Exception ignored) {}
        }

        private void ensureRendererLocked(String hash, File file) throws Exception {
            if (hash.equals(currentHash) && currentRenderer != null) return;
            closeRendererLocked();
            currentFd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
            currentRenderer = new PdfRenderer(currentFd);
            currentHash = hash;
        }

        private void closeRendererLocked() {
            if (currentRenderer != null) {
                try { currentRenderer.close(); } catch (Exception ignored) {}
                currentRenderer = null;
            }
            if (currentFd != null) {
                try { currentFd.close(); } catch (Exception ignored) {}
                currentFd = null;
            }
            currentHash = null;
        }

        private int inspectPageCount(File file, String hash) {
            synchronized (pdfLock) {
                try {
                    ensureRendererLocked(hash, file);
                    return currentRenderer != null ? currentRenderer.getPageCount() : 0;
                } catch (Exception e) {
                    return 0;
                }
            }
        }

        private boolean containsPdfHeader(byte[] data, int len) {
            int limit = Math.min(len - 4, 1024);
            for (int i = 0; i <= limit; i++) {
                if (data[i] == '%' && data[i + 1] == 'P' && data[i + 2] == 'D' && data[i + 3] == 'F' && data[i + 4] == '-') {
                    return true;
                }
            }
            return false;
        }

        private String sanitizeFileName(String title, String board, String paperCode) {
            String base = ((board == null ? "RajPaper" : board) + "_" + (title == null ? "Paper" : title) + (paperCode != null && !paperCode.isEmpty() ? "_" + paperCode : ""))
                .replaceAll("[^a-zA-Z0-9._-]+", "_")
                .replaceAll("_+", "_")
                .replaceAll("^_|_$", "");
            if (base.length() > 72) base = base.substring(0, 72);
            if (base.isEmpty()) base = "RajPaper_PDF";
            return base + ".pdf";
        }

        private JSONObject buildExportResult(boolean ok, String fileName, String path, String error) {
            JSONObject obj = new JSONObject();
            try {
                obj.put("ok", ok);
                if (fileName != null) obj.put("fileName", fileName);
                if (path != null) obj.put("path", path);
                if (error != null) obj.put("error", error);
            } catch (Exception ignored) {}
            return obj;
        }

        private String withUniqueSuffix(String fileName) {
            String stem = fileName.endsWith(".pdf") ? fileName.substring(0, fileName.length() - 4) : fileName;
            return stem + "_" + (System.currentTimeMillis() % 100000) + ".pdf";
        }

        private JSONObject exportToPublicDownloadsDetail(File srcFile, String fileName) {
            if (srcFile == null || !srcFile.exists() || srcFile.length() < 100) {
                return buildExportResult(false, fileName, null, "PDF file app storage me nahi mili.");
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = context.getContentResolver();
                String[] candidates = new String[] { fileName, withUniqueSuffix(fileName) };
                Exception lastErr = null;
                for (String targetName : candidates) {
                    Uri itemUri = null;
                    try {
                        ContentValues values = new ContentValues();
                        values.put(MediaStore.Downloads.DISPLAY_NAME, targetName);
                        values.put(MediaStore.Downloads.MIME_TYPE, "application/pdf");
                        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/RajPaper");
                        values.put(MediaStore.Downloads.IS_PENDING, 1);
                        itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                        if (itemUri == null) {
                            lastErr = new Exception("MediaStore insert returned null");
                            continue;
                        }
                        try (InputStream in = new FileInputStream(srcFile);
                             OutputStream out = resolver.openOutputStream(itemUri)) {
                            if (out == null) {
                                throw new Exception("Could not open Downloads output stream");
                            }
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = in.read(buf)) != -1) {
                                out.write(buf, 0, n);
                            }
                            out.flush();
                        }
                        values.clear();
                        values.put(MediaStore.Downloads.IS_PENDING, 0);
                        resolver.update(itemUri, values, null, null);
                        return buildExportResult(true, targetName, "Downloads/RajPaper/" + targetName, null);
                    } catch (Exception e) {
                        lastErr = e;
                        if (itemUri != null) {
                            try { resolver.delete(itemUri, null, null); } catch (Exception ignored) {}
                        }
                    }
                }
                String reason = lastErr != null && lastErr.getMessage() != null
                    ? lastErr.getMessage()
                    : "Downloads folder me save nahi ho paya.";
                return buildExportResult(false, fileName, null, reason);
            } else {
                try {
                    File dl = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "RajPaper");
                    if (!dl.exists() && !dl.mkdirs()) {
                        return buildExportResult(false, fileName, null, "Storage permission allow karein (App Settings > Permissions).");
                    }
                    File dest = new File(dl, fileName);
                    if (dest.exists()) {
                        dest = new File(dl, withUniqueSuffix(fileName));
                    }
                    try (InputStream in = new FileInputStream(srcFile);
                         OutputStream out = new FileOutputStream(dest)) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                        out.flush();
                    }
                    try {
                        MediaScannerConnection.scanFile(
                            context,
                            new String[] { dest.getAbsolutePath() },
                            new String[] { "application/pdf" },
                            null
                        );
                    } catch (Exception ignored) {}
                    return buildExportResult(true, dest.getName(), "Downloads/RajPaper/" + dest.getName(), null);
                } catch (SecurityException se) {
                    return buildExportResult(false, fileName, null, "Storage permission allow karein (App Settings > Permissions).");
                } catch (Exception e) {
                    return buildExportResult(false, fileName, null, e.getMessage() != null ? e.getMessage() : "Downloads me save nahi ho paya.");
                }
            }
        }

        private boolean exportToPublicDownloads(File srcFile, String fileName) {
            return exportToPublicDownloadsDetail(srcFile, fileName).optBoolean("ok", false);
        }

        private void emitExportEvent(final String reqId, final JSONObject result) {
            if (webView == null) return;
            try {
                result.put("reqId", reqId);
                final String js = "if(window.__rpExportEvent){window.__rpExportEvent(" + result.toString() + ");}";
                webView.post(new Runnable() {
                    @Override
                    public void run() {
                        webView.evaluateJavascript(js, null);
                    }
                });
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public boolean hasOffline(String url) {
            if (url == null || url.isEmpty()) return false;
            File f = pdfFileForUrl(url);
            return f.exists() && f.length() > 100;
        }

        @JavascriptInterface
        public String getOfflineListJson() {
            JSONArray out = new JSONArray();
            synchronized (indexLock) {
                JSONObject idx = readIndexLocked();
                Iterator<String> keys = idx.keys();
                boolean dirty = false;
                Set<String> missing = new HashSet<>();
                while (keys.hasNext()) {
                    String k = keys.next();
                    JSONObject item = idx.optJSONObject(k);
                    if (item == null) continue;
                    File f = new File(storeDir, k + ".pdf");
                    if (!f.exists() || f.length() < 100) {
                        missing.add(k);
                        dirty = true;
                        continue;
                    }
                    try {
                        item.put("sizeBytes", f.length());
                        out.put(item);
                    } catch (Exception ignored) {}
                }
                if (dirty) {
                    for (String m : missing) idx.remove(m);
                    writeIndexLocked(idx);
                }
            }
            return out.toString();
        }

        @JavascriptInterface
        public String getPdfInfo(String url) {
            JSONObject res = new JSONObject();
            try {
                String norm = normalizeUrl(url);
                String hash = sha256(norm);
                File f = new File(storeDir, hash + ".pdf");
                if (!f.exists() || f.length() < 100) {
                    res.put("ok", false);
                    res.put("error", "Not downloaded yet");
                    return res.toString();
                }
                synchronized (pdfLock) {
                    ensureRendererLocked(hash, f);
                    int count = currentRenderer.getPageCount();
                    JSONArray ratios = new JSONArray();
                    double defaultRatio = 1.414;
                    for (int i = 0; i < Math.min(count, 200); i++) {
                        if (i == 0 || count <= 40) {
                            PdfRenderer.Page page = currentRenderer.openPage(i);
                            try {
                                double r = (double) page.getHeight() / Math.max(1.0, (double) page.getWidth());
                                if (i == 0) defaultRatio = r;
                                ratios.put(Math.round(r * 1000.0) / 1000.0);
                            } finally {
                                page.close();
                            }
                        } else {
                            ratios.put(Math.round(defaultRatio * 1000.0) / 1000.0);
                        }
                    }
                    res.put("ok", true);
                    res.put("pageCount", count);
                    res.put("sizeBytes", f.length());
                    res.put("defaultRatio", Math.round(defaultRatio * 1000.0) / 1000.0);
                    res.put("ratios", ratios);
                }
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("error", e.getMessage() != null ? e.getMessage() : "Corrupted PDF");
                } catch (Exception ignored) {}
            }
            return res.toString();
        }

        @JavascriptInterface
        public boolean exportSavedCopy(String url, String title, String board, String paperCode) {
            File f = pdfFileForUrl(url);
            if (!f.exists() || f.length() < 100) return false;
            return exportToPublicDownloads(f, sanitizeFileName(title, board, paperCode));
        }

        @JavascriptInterface
        public String exportSavedCopyDetail(String url, String title, String board, String paperCode) {
            File f = pdfFileForUrl(url);
            return exportToPublicDownloadsDetail(f, sanitizeFileName(title, board, paperCode)).toString();
        }

        @JavascriptInterface
        public void exportSavedCopyAsync(final String url, final String title, final String board, final String paperCode, final String reqId) {
            executor.execute(new Runnable() {
                @Override
                public void run() {
                    File f = pdfFileForUrl(url);
                    JSONObject result = exportToPublicDownloadsDetail(f, sanitizeFileName(title, board, paperCode));
                    emitExportEvent(reqId, result);
                }
            });
        }

        @JavascriptInterface
        public boolean deleteOffline(String url) {
            if (url == null) return false;
            String hash = sha256(normalizeUrl(url));
            synchronized (pdfLock) {
                if (hash.equals(currentHash)) {
                    closeRendererLocked();
                }
            }
            // Clear cached page images for this hash
            Map<String, byte[]> snapshot = pageCache.snapshot();
            for (String k : snapshot.keySet()) {
                if (k.startsWith(hash + "_")) pageCache.remove(k);
            }
            File f = new File(storeDir, hash + ".pdf");
            boolean deleted = !f.exists() || f.delete();
            synchronized (indexLock) {
                JSONObject idx = readIndexLocked();
                idx.remove(hash);
                writeIndexLocked(idx);
            }
            return deleted;
        }

        @JavascriptInterface
        public void releaseTempPdf(String url) {
            if (url == null || url.isEmpty()) return;
            String hash = sha256(normalizeUrl(url));
            synchronized (pdfLock) {
                if (hash.equals(currentHash)) {
                    closeRendererLocked();
                }
            }
            Map<String, byte[]> snapshot = pageCache.snapshot();
            for (String k : snapshot.keySet()) {
                if (k.startsWith(hash + "_")) pageCache.remove(k);
            }
            File f = new File(storeDir, hash + ".pdf");
            if (f.exists()) f.delete();
            File tmp = new File(storeDir, hash + ".pdf.tmp");
            if (tmp.exists()) tmp.delete();
            synchronized (indexLock) {
                JSONObject idx = readIndexLocked();
                idx.remove(hash);
                writeIndexLocked(idx);
            }
        }

        @JavascriptInterface
        public long getTempCacheBytes() {
            long total = 0;
            try {
                File[] files = storeDir.listFiles();
                if (files != null) {
                    for (File f : files) {
                        if (f.isFile()) total += f.length();
                    }
                }
            } catch (Exception ignored) {}
            return total;
        }

        @JavascriptInterface
        public void clearTempCache() {
            synchronized (pdfLock) {
                closeRendererLocked();
            }
            pageCache.evictAll();
            try {
                File[] files = storeDir.listFiles();
                if (files != null) {
                    for (File f : files) {
                        f.delete();
                    }
                }
            } catch (Exception ignored) {}
            try {
                File legacyDir = new File(context.getFilesDir(), "rajpaper_pdfs");
                if (legacyDir.exists()) deleteDirRecursive(legacyDir);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void cancelDownload(String url) {
            String hash = sha256(normalizeUrl(url));
            AtomicBoolean flag = activeDownloads.get(hash);
            if (flag != null) flag.set(true);
        }

        @JavascriptInterface
        public String downloadPdf(
            final String rawUrl,
            final String title,
            final String board,
            final String docKind,
            final String paperCode,
            final int year,
            final boolean savePublicCopy
        ) {
            final String normUrl = normalizeUrl(rawUrl);
            if (!isAllowedUrl(normUrl)) {
                emitProgress(rawUrl, "error", 0, 0, 0, "Blocked untrusted PDF URL");
                return "blocked";
            }
            final String hash = sha256(normUrl);
            final File destFile = new File(storeDir, hash + ".pdf");

            // Already saved offline inside APK -> instant completion!
            if (destFile.exists() && destFile.length() > 100) {
                if (savePublicCopy) {
                    executor.execute(new Runnable() {
                        @Override
                        public void run() {
                            boolean copied = exportToPublicDownloads(destFile, sanitizeFileName(title, board, paperCode));
                            emitProgress(rawUrl, copied ? "exported" : "done", 100, destFile.length(), destFile.length(), null);
                        }
                    });
                } else {
                    emitProgress(rawUrl, "done", 100, destFile.length(), destFile.length(), null);
                }
                return "cached";
            }

            AtomicBoolean existing = activeDownloads.get(hash);
            if (existing != null) {
                return "running";
            }
            final AtomicBoolean cancelled = new AtomicBoolean(false);
            activeDownloads.put(hash, cancelled);
            emitProgress(rawUrl, "start", 2, 0, 0, null);

            executor.execute(new Runnable() {
                @Override
                public void run() {
                    File tmpFile = new File(storeDir, hash + ".pdf.tmp");
                    List<PdfCandidate> candidates = buildCandidateRequests(normUrl);
                    String primaryHost = "official server";
                    String primaryFile = "";
                    try {
                        URL pu = new URL(normUrl);
                        primaryHost = pu.getHost();
                        String pp = pu.getPath();
                        int sl = pp.lastIndexOf('/');
                        if (sl >= 0 && sl < pp.length() - 1) primaryFile = pp.substring(sl + 1);
                    } catch (Exception ignored) {}

                    Exception primaryErr = null;
                    Exception httpErr = null;
                    Exception lastErr = null;
                    boolean seenOfficial = false;
                    boolean success = false;
                    boolean wasCancelled = false;

                    for (int attemptIdx = 0; attemptIdx < candidates.size() && !success && !wasCancelled; attemptIdx++) {
                        PdfCandidate cand = candidates.get(attemptIdx);
                        String startUrl = cand.url;
                        boolean isFirstOfficial = !cand.isMirror && !seenOfficial;
                        if (!cand.isMirror) seenOfficial = true;
                        int connectMs = cand.isMirror ? 8000 : (isFirstOfficial ? 15000 : 6000);
                        int readMs = cand.isMirror ? 25000 : (isFirstOfficial ? 35000 : 12000);
                        if (attemptIdx > 0 && candidates.size() > 1) {
                            int stepPct = Math.min(18, 2 + Math.round((attemptIdx * 16.0f) / candidates.size()));
                            emitProgress(rawUrl, "progress", stepPct, 0, 0, null);
                        }
                        HttpURLConnection conn = null;
                        try {
                            String currentUrl = startUrl;
                            int status = 0;
                            for (int hop = 0; hop < 6; hop++) {
                                if (cancelled.get()) { wasCancelled = true; throw new Exception("Cancelled"); }
                                if (!isAllowedUrl(currentUrl)) {
                                    throw new Exception("Redirected to untrusted host");
                                }
                                URL u = new URL(currentUrl);
                                conn = (HttpURLConnection) u.openConnection();
                                if (conn instanceof HttpsURLConnection && aiaSocketFactory != null) {
                                    ((HttpsURLConnection) conn).setSSLSocketFactory(aiaSocketFactory);
                                }
                                conn.setInstanceFollowRedirects(false);
                                conn.setConnectTimeout(connectMs);
                                conn.setReadTimeout(readMs);
                                conn.setRequestProperty("User-Agent", MOBILE_UA);
                                if (cand.isMirror) {
                                    conn.setRequestProperty("Accept", "application/octet-stream,application/pdf,*/*");
                                } else {
                                    conn.setRequestProperty("Accept", "application/pdf,text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
                                    conn.setRequestProperty("Accept-Language", "en-IN,en;q=0.9");
                                    conn.setRequestProperty("Accept-Encoding", "gzip, deflate");
                                    conn.setRequestProperty("Upgrade-Insecure-Requests", "1");
                                    conn.setRequestProperty("Sec-Fetch-Dest", "document");
                                    conn.setRequestProperty("Sec-Fetch-Mode", "navigate");
                                    conn.setRequestProperty("Sec-Fetch-Site", cand.referer != null ? "same-origin" : "none");
                                    if (cand.referer != null) {
                                        conn.setRequestProperty("Referer", cand.referer);
                                    }
                                }
                                status = conn.getResponseCode();
                                if (status == HttpURLConnection.HTTP_MOVED_PERM ||
                                    status == HttpURLConnection.HTTP_MOVED_TEMP ||
                                    status == HttpURLConnection.HTTP_SEE_OTHER ||
                                    status == 307 || status == 308) {
                                    String loc = conn.getHeaderField("Location");
                                    conn.disconnect();
                                    if (loc == null || loc.isEmpty()) throw new Exception("Invalid redirect");
                                    String resolved = new URL(u, loc.trim().replace(" ", "%20")).toString();
                                    try {
                                        currentUrl = new URL(resolved).toURI().toASCIIString();
                                    } catch (Exception ignored) {
                                        currentUrl = resolved;
                                    }
                                    continue;
                                }
                                break;
                            }
                            if (conn == null || status < 200 || status >= 300) {
                                throw new Exception("Official server returned HTTP " + status);
                            }

                            long totalBytes = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                                ? conn.getContentLengthLong()
                                : conn.getContentLength();
                            String enc = conn.getContentEncoding();
                            InputStream rawIn = new BufferedInputStream(conn.getInputStream(), 16384);
                            InputStream in = rawIn;
                            if (enc != null && enc.toLowerCase().contains("gzip")) {
                                in = new GZIPInputStream(rawIn);
                            } else if (enc != null && enc.toLowerCase().contains("deflate")) {
                                in = new InflaterInputStream(rawIn);
                            }

                            long downloaded = 0;
                            boolean headerChecked = false;
                            long lastEmit = 0;
                            byte[] buf = new byte[16384];
                            try (FileOutputStream out = new FileOutputStream(tmpFile)) {
                                int n;
                                while ((n = in.read(buf)) != -1) {
                                    if (cancelled.get()) {
                                        wasCancelled = true;
                                        throw new Exception("Cancelled");
                                    }
                                    if (!headerChecked) {
                                        if (n < 5) {
                                            ByteArrayOutputStream head = new ByteArrayOutputStream();
                                            head.write(buf, 0, n);
                                            int more;
                                            while (head.size() < 64 && (more = in.read(buf)) != -1) {
                                                head.write(buf, 0, more);
                                            }
                                            byte[] hb = head.toByteArray();
                                            if (!containsPdfHeader(hb, hb.length)) {
                                                throw new Exception("Official server did not return a valid PDF");
                                            }
                                            headerChecked = true;
                                            out.write(hb);
                                            downloaded += hb.length;
                                            continue;
                                        }
                                        if (!containsPdfHeader(buf, n)) {
                                            throw new Exception("Official server did not return a valid PDF");
                                        }
                                        headerChecked = true;
                                    }
                                    out.write(buf, 0, n);
                                    downloaded += n;

                                    long now = System.currentTimeMillis();
                                    if (now - lastEmit > 160) {
                                        lastEmit = now;
                                        int pct = totalBytes > 0
                                            ? (int) Math.min(98, Math.round((downloaded * 100.0) / totalBytes))
                                            : -1;
                                        emitProgress(rawUrl, "progress", pct, downloaded, Math.max(0, totalBytes), null);
                                    }
                                }
                                out.getFD().sync();
                            } finally {
                                try { in.close(); } catch (Exception ignored) {}
                            }

                            if (!headerChecked || downloaded < 100) {
                                throw new Exception("Official server returned an empty PDF");
                            }

                            if (destFile.exists()) destFile.delete();
                            if (!tmpFile.renameTo(destFile)) {
                                throw new Exception("Could not cache PDF for streaming");
                            }
                            pruneTempCache(hash);

                            int pages = inspectPageCount(destFile, hash);
                            emitProgress(rawUrl, "done", 100, destFile.length(), destFile.length(), null);
                            success = true;
                        } catch (Exception e) {
                            if (tmpFile.exists()) tmpFile.delete();
                            int code = extractHttpCode(e);
                            if (!cand.isMirror) {
                                if (isFirstOfficial) primaryErr = e;
                                if (code == 403 || code == 404 || code >= 500) {
                                    if (httpErr == null || code == 403) httpErr = e;
                                }
                                lastErr = e;
                            }
                            if ("Cancelled".equals(e.getMessage()) || cancelled.get()) {
                                wasCancelled = true;
                            } else if (code == 0 && !cand.isMirror) {
                                // Official host itself timed out, failed DNS, or failed SSL — skip other paths on the exact same host
                                String errLow = (e.getMessage() != null ? e.getMessage() : "").toLowerCase();
                                boolean hostDown = (e instanceof SocketTimeoutException)
                                    || (e instanceof SSLHandshakeException)
                                    || errLow.contains("unknownhost")
                                    || errLow.contains("unable to resolve")
                                    || errLow.contains("failed to connect")
                                    || errLow.contains("timed out");
                                if (hostDown) {
                                    String failedHost = "";
                                    try { failedHost = new URL(startUrl).getHost().toLowerCase(); } catch (Exception ignored) {}
                                    while (attemptIdx + 1 < candidates.size()) {
                                        String nextHost = "";
                                        try { nextHost = new URL(candidates.get(attemptIdx + 1).url).getHost().toLowerCase(); } catch (Exception ignored) {}
                                        if (failedHost.equals(nextHost)) {
                                            attemptIdx++;
                                        } else {
                                            break;
                                        }
                                    }
                                }
                            }
                        } finally {
                            if (conn != null) conn.disconnect();
                        }
                    }

                    activeDownloads.remove(hash);
                    if (wasCancelled) {
                        emitProgress(rawUrl, "cancelled", 0, 0, 0, null);
                    } else if (!success) {
                        // Prefer primary host HTTP/SSL error over fallback timeout/DNS errors
                        Exception reportErr = primaryErr != null && extractHttpCode(primaryErr) > 0
                            ? primaryErr
                            : (httpErr != null ? httpErr : (primaryErr != null ? primaryErr : lastErr));
                        emitProgress(rawUrl, "error", 0, 0, 0, friendlyError(reportErr, primaryHost, primaryFile));
                    }
                }
            });
            return "started";
        }

        private byte[] renderPageJpegBytes(File f, String hash, int pageIdx, int reqW) throws Exception {
            int safeW = Math.max(360, Math.min(2048, reqW));
            String cacheKey = hash + "_" + pageIdx + "_" + safeW;
            byte[] cached = pageCache.get(cacheKey);
            if (cached != null) {
                return cached;
            }
            byte[] jpegBytes;
            synchronized (pdfLock) {
                ensureRendererLocked(hash, f);
                if (pageIdx < 0 || pageIdx >= currentRenderer.getPageCount()) {
                    throw new IndexOutOfBoundsException("Page out of range");
                }
                PdfRenderer.Page page = currentRenderer.openPage(pageIdx);
                try {
                    int pw = Math.max(1, page.getWidth());
                    int ph = Math.max(1, page.getHeight());
                    int targetW = safeW;
                    int targetH = (int) Math.round(((double) targetW * ph) / pw);
                    if (targetH > 3600) {
                        targetH = 3600;
                        targetW = Math.max(1, (int) Math.round(((double) targetH * pw) / ph));
                    }
                    Bitmap bitmap = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888);
                    bitmap.eraseColor(Color.WHITE);
                    page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                    ByteArrayOutputStream bos = new ByteArrayOutputStream(64 * 1024);
                    bitmap.compress(Bitmap.CompressFormat.JPEG, 86, bos);
                    bitmap.recycle();
                    jpegBytes = bos.toByteArray();
                } finally {
                    page.close();
                }
            }
            pageCache.put(cacheKey, jpegBytes);
            return jpegBytes;
        }

        private void emitPageEvent(final String reqId, final boolean ok, final String dataUrl, final String error) {
            if (webView == null) return;
            try {
                JSONObject payload = new JSONObject();
                payload.put("reqId", reqId);
                payload.put("ok", ok);
                if (dataUrl != null) payload.put("dataUrl", dataUrl);
                if (error != null) payload.put("error", error);
                final String js = "if(window.__rpPageEvent){window.__rpPageEvent(" + payload.toString() + ");}";
                webView.post(new Runnable() {
                    @Override
                    public void run() {
                        webView.evaluateJavascript(js, null);
                    }
                });
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void requestPageDataUrl(final String rawUrl, final int pageIdx, final int reqW, final String reqId) {
            renderExecutor.execute(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (rawUrl == null || rawUrl.isEmpty()) {
                            emitPageEvent(reqId, false, null, "Missing PDF url");
                            return;
                        }
                        String hash = sha256(normalizeUrl(rawUrl));
                        File f = new File(storeDir, hash + ".pdf");
                        if (!f.exists() || f.length() < 100) {
                            emitPageEvent(reqId, false, null, "PDF not saved inside app");
                            return;
                        }
                        byte[] jpeg = renderPageJpegBytes(f, hash, pageIdx, reqW);
                        String b64 = Base64.encodeToString(jpeg, Base64.NO_WRAP);
                        emitPageEvent(reqId, true, "data:image/jpeg;base64," + b64, null);
                    } catch (Exception e) {
                        emitPageEvent(reqId, false, null, e.getMessage() != null ? e.getMessage() : "PDF page render failed");
                    }
                }
            });
        }

        WebResourceResponse intercept(Uri uri) {
            try {
                String path = uri.getPath();
                String rawUrl = uri.getQueryParameter("url");
                if (rawUrl == null || rawUrl.isEmpty()) {
                    return textResp(400, "Missing url");
                }
                String hash = sha256(normalizeUrl(rawUrl));
                File f = new File(storeDir, hash + ".pdf");
                if (!f.exists() || f.length() < 100) {
                    return textResp(404, "PDF not downloaded");
                }

                if ("/__rp_pdf/file".equals(path)) {
                    Map<String, String> headers = new HashMap<>();
                    headers.put("Cache-Control", "private, max-age=3600");
                    headers.put("Access-Control-Allow-Origin", "*");
                    headers.put("Content-Type", "application/pdf");
                    headers.put("Content-Length", String.valueOf(f.length()));
                    return new WebResourceResponse(
                        "application/pdf",
                        null,
                        200,
                        "OK",
                        headers,
                        new FileInputStream(f)
                    );
                }

                if ("/__rp_pdf/page".equals(path)) {
                    int pageIdx = 0;
                    int reqW = 900;
                    try { pageIdx = Integer.parseInt(uri.getQueryParameter("page")); } catch (Exception ignored) {}
                    try { reqW = Integer.parseInt(uri.getQueryParameter("w")); } catch (Exception ignored) {}
                    try {
                        byte[] jpegBytes = renderPageJpegBytes(f, hash, pageIdx, reqW);
                        return imgResp(jpegBytes);
                    } catch (IndexOutOfBoundsException oob) {
                        return textResp(404, "Page out of range");
                    }
                }
                return textResp(404, "Unknown route");
            } catch (Exception e) {
                return textResp(500, e.getMessage() != null ? e.getMessage() : "PDF render error");
            }
        }

        private WebResourceResponse imgResp(byte[] bytes) {
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "private, max-age=3600");
            headers.put("Access-Control-Allow-Origin", "*");
            headers.put("Content-Type", "image/jpeg");
            headers.put("Content-Length", String.valueOf(bytes.length));
            return new WebResourceResponse(
                "image/jpeg",
                null,
                200,
                "OK",
                headers,
                new ByteArrayInputStream(bytes)
            );
        }

        private WebResourceResponse textResp(int code, String msg) {
            Map<String, String> headers = new HashMap<>();
            headers.put("Access-Control-Allow-Origin", "*");
            return new WebResourceResponse(
                "text/plain",
                "UTF-8",
                code,
                code == 404 ? "Not Found" : "Error",
                headers,
                new ByteArrayInputStream(msg.getBytes(StandardCharsets.UTF_8))
            );
        }

        void close() {
            synchronized (pdfLock) {
                closeRendererLocked();
            }
            executor.shutdownNow();
            renderExecutor.shutdownNow();
            pageCache.evictAll();
        }
    }
}
`;

  const mirrorRepo = (
    process.env.MIRROR_REPO ||
    process.env.GITHUB_REPOSITORY ||
    'vikramgehlot526-cpu/Raj-Paper-'
  ).trim();
  fs.writeFileSync(
    mainActPath,
    mainActivitySource
      .replaceAll('__PKG_NAME__', pkgName)
      .replaceAll('__MIRROR_REPO__', mirrorRepo),
    'utf8'
  );
  console.log(`Updated ${mainActPath} with native RajPaperPdfEngine (GitHub Releases mirror ${mirrorRepo}/pdf-mirror-rssb + official fallback + PdfRenderer).`);
}
