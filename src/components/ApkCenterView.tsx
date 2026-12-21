import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  FolderArchive,
  RefreshCw,
  Settings,
  ShieldAlert,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { SyncConfig } from '../types';
import {
  GITHUB_WORKFLOW_YML,
  generateAndroidApkProjectZip,
  generateFixedPcHtml,
} from '../lib/generators';
import {
  DiagnosticReport,
  openInstallUnknownSettings,
  probeEnvironmentApis,
} from '../lib/nativeBridge';
import { copyTextToClipboard, triggerAnchorDownload } from '../lib/utils';
import { PWAInstallButton } from './PWAInstallButton';

interface ApkCenterViewProps {
  cfg: SyncConfig;
  onToast: (msg: string) => void;
}

const EVALUATION_ITEMS = [
  {
    feature: 'Pasang APK (Android)',
    problem:
      'Versi lama mengubah seluruh APK menjadi satu string besar (rawan crash OOM) dan belum menyediakan bridge native.',
    fix: 'Bridge chunked per 192 KB ke MediaStore.Downloads, salin ke FileProvider, serta cek izin Sumber tidak dikenal otomatis.',
  },
  {
    feature: 'Lokasi File',
    problem:
      'Hidden iframe intent diblokir Chrome/WebView karena kehilangan user gesture dan selalu gagal di PC.',
    fix: 'Modal detail lokasi dengan tautan langsung intent (Android), native openDownloads/openFile (APK), dan pilih folder simpan (PC).',
  },
  {
    feature: 'Origin WebView APK',
    problem:
      'Memuat file:///android_asset membatasi enkripsi Web Crypto, kamera QR, dan SSE di beberapa perangkat Android.',
    fix: 'Menggunakan WebViewAssetLoader agar aplikasi berjalan di origin HTTPS aman.',
  },
  {
    feature: 'Stabilitas Unduhan & P2P',
    problem:
      'Object URL terlalu cepat dilepas dan interval polling P2P tidak dibersihkan saat ganti ruang.',
    fix: 'Batas aman Object URL 60 detik, cache IndexedDB lokal, dan pembersihan timer otomatis saat menyambung ulang.',
  },
];

export const ApkCenterView: React.FC<ApkCenterViewProps> = ({ cfg, onToast }) => {
  const [buildingZip, setBuildingZip] = useState(false);
  const [report, setReport] = useState<DiagnosticReport | null>(null);

  const handleDownloadPcHtml = () => {
    const html = generateFixedPcHtml(cfg.url, cfg.room);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    triggerAnchorDownload(blob, 'Kirim-File-Sync-v4-PC.html');
    onToast('Mengunduh HTML v4 untuk komputer (PC)');
  };

  const handleDownloadApkProject = async () => {
    setBuildingZip(true);
    try {
      const zip = await generateAndroidApkProjectZip(cfg.url, cfg.room);
      triggerAnchorDownload(zip, 'Kirim-File-Android-APK-v4-Project.zip');
      onToast('Proyek APK Android (.zip) berhasil diunduh');
    } catch (err) {
      onToast(`Gagal membuat ZIP proyek APK: ${(err as Error).message}`);
    } finally {
      setBuildingZip(false);
    }
  };

  const handleRunProbe = () => {
    setReport(probeEnvironmentApis());
  };

  const handleCopyWorkflow = async () => {
    const ok = await copyTextToClipboard(GITHUB_WORKFLOW_YML);
    onToast(
      ok
        ? 'Isi build-apk.yml disalin! Tempel di GitHub Actions → set up a workflow yourself.'
        : 'Gagal menyalin otomatis. Buka catatan atau salin manual.'
    );
  };

  return (
    <div className="space-y-6">
      {/* 3 balanced primary download/install cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
        <article className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div>
            <div className="flex items-center gap-2.5 text-sky-600 dark:text-sky-400">
              <FolderArchive className="h-5 w-5 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Proyek APK Android
              </h2>
            </div>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Kode sumber Android Kotlin lengkap dengan perbaikan <strong>Pasang APK</strong>,{' '}
              <strong>Lokasi File</strong>, WebView HTTPS, dan GitHub Actions otomatis.
            </p>
          </div>
          <div className="mt-5">
            <button
              type="button"
              disabled={buildingZip}
              onClick={handleDownloadApkProject}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-60 transition min-h-[44px]"
            >
              <Download className="h-4 w-4 shrink-0" />
              <span>{buildingZip ? 'Menyiapkan ZIP…' : 'Unduh Proyek (.zip)'}</span>
            </button>
          </div>
        </article>

        <article className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div>
            <div className="flex items-center gap-2.5 text-indigo-600 dark:text-indigo-400">
              <FileCode2 className="h-5 w-5 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                HTML Komputer (PC)
              </h2>
            </div>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Satu file HTML mandiri untuk Windows, macOS, atau Linux yang langsung terhubung ke
              ruang dan database yang sama.
            </p>
          </div>
          <div className="mt-5">
            <button
              type="button"
              onClick={handleDownloadPcHtml}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[44px]"
            >
              <Download className="h-4 w-4 shrink-0" />
              <span>Unduh HTML PC</span>
            </button>
          </div>
        </article>

        <article className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div>
            <div className="flex items-center gap-2.5 text-emerald-600 dark:text-emerald-400">
              <Smartphone className="h-5 w-5 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Pasang Instan (PWA)
              </h2>
            </div>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Pasang langsung ke layar utama HP/PC tanpa menunggu kompilasi APK. Di Chrome Android:
              menu ⋮ → Tambahkan ke layar utama.
            </p>
          </div>
          <div className="mt-5">
            <PWAInstallButton className="w-full" />
            <div className="mt-2 text-center text-xs text-slate-500 dark:text-slate-400">
              Tersedia di Chrome, Edge, dan Safari iOS.
            </div>
          </div>
        </article>
      </div>

      {/* Clear step-by-step build guide */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Cara Build File .apk Tanpa Android Studio
        </h3>
        <ol className="mt-3 space-y-2.5 text-sm text-slate-700 dark:text-slate-300 list-decimal list-inside leading-relaxed">
          <li>
            Klik <strong>Unduh Proyek (.zip)</strong> lalu ekstrak seluruh isinya. Pastikan isi
            folder proyek (<span className="font-mono text-xs">settings.gradle.kts</span>,{' '}
            <span className="font-mono text-xs">build.gradle.kts</span>, dan folder{' '}
            <span className="font-mono text-xs">app/</span>) berada langsung di root repository,
            bukan masih berupa file <span className="font-mono text-xs">.zip</span>.
          </li>
          <li>
            Buat repository baru di GitHub (disarankan <strong>Private</strong>) dan unggah semua
            file tersebut.
          </li>
          <li>
            Buka tab <strong>Actions</strong>. Jika muncul halaman{' '}
            <em>Get started with GitHub Actions</em> (karena browser HP sering melewati folder
            tersembunyi <span className="font-mono text-xs">.github</span>), ketuk{' '}
            <strong>set up a workflow yourself →</strong>, ganti nama file menjadi{' '}
            <span className="font-mono text-xs">build-apk.yml</span>, tempel isi YAML di bawah,
            lalu ketuk <strong>Commit changes</strong>.
          </li>
          <li>
            Proses build akan berjalan otomatis (±3 menit). Setelah centang hijau, unduh artifact{' '}
            <strong>KirimFile-v4-APK</strong> lalu pasang{' '}
            <span className="font-mono text-xs">app-debug.apk</span> di HP Anda.
          </li>
        </ol>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyWorkflow}
            className="inline-flex items-center gap-2 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/50 px-4 py-2 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 transition min-h-[40px]"
          >
            <Copy className="h-3.5 w-3.5 shrink-0" />
            <span>Salin build-apk.yml</span>
          </button>
        </div>
        <div className="mt-4 flex items-start gap-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/70 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            Jaga kerahasiaan kode ruang Anda — jangan unggah file HTML atau ZIP yang berisi ruang
            pribadi ke repository publik.
          </span>
        </div>
      </section>

      {/* Diagnostics row */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Diagnostik Perangkat
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Periksa apakah bridge native Android, izin pasang APK, dan fitur browser aktif.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {report?.bridges.some(
              (b) => b.name === 'KirimNative' && b.methods.includes('openInstallSettings')
            ) && (
              <button
                type="button"
                onClick={() => {
                  if (!openInstallUnknownSettings()) {
                    onToast('Buka Pengaturan HP → Aplikasi → Kirim File → Sumber tidak dikenal');
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[40px]"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>Izin Pasang APK</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleRunProbe}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[40px]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{report ? 'Cek Ulang' : 'Periksa API'}</span>
            </button>
          </div>
        </div>

        {report && (
          <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {report.bridges.map((b) => (
                <div key={b.name} className="py-2.5 first:pt-0 last:pb-0 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      window.{b.name}
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        b.status === 'Tidak ada'
                          ? 'text-slate-500 dark:text-slate-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {b.status === 'Tidak ada' ? 'Tidak tersedia' : `Aktif (${b.methods.length})`}
                    </span>
                  </div>
                  {b.methods.length > 0 && (
                    <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 break-words">
                      {b.methods.join(', ')}
                    </p>
                  )}
                </div>
              ))}
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {report.webApis.map((api) => (
                <div key={api.name} className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0">
                  {api.supported ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="h-4 w-4 text-slate-400 dark:text-slate-500 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {api.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{api.note}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Collapsible technical changelog */}
      <details className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-slate-800 dark:text-slate-200">
          <span>Catatan perubahan teknis dari versi sebelumnya</span>
          <ChevronDown className="h-4 w-4 text-slate-500 transition-transform group-open:rotate-180" />
        </summary>
        <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
          {EVALUATION_ITEMS.map((item) => (
            <div key={item.feature} className="py-3 first:pt-1 last:pb-0 grid grid-cols-1 md:grid-cols-12 gap-2.5 text-sm">
              <div className="md:col-span-3 font-semibold text-slate-900 dark:text-slate-100">
                {item.feature}
              </div>
              <div className="md:col-span-4 text-slate-500 dark:text-slate-400 text-xs leading-relaxed">
                {item.problem}
              </div>
              <div className="md:col-span-5 text-slate-700 dark:text-slate-300 text-xs leading-relaxed">
                {item.fix}
              </div>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
};
