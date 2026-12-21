import React, { useState } from 'react';
import {
  CheckCircle2,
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
import { generateAndroidApkProjectZip, generateFixedPcHtml } from '../lib/generators';
import {
  DiagnosticReport,
  openInstallUnknownSettings,
  probeEnvironmentApis,
} from '../lib/nativeBridge';
import { triggerAnchorDownload } from '../lib/utils';
import { PWAInstallButton } from './PWAInstallButton';

interface ApkCenterViewProps {
  cfg: SyncConfig;
  onToast: (msg: string) => void;
}

const EVALUATION_ITEMS = [
  {
    feature: 'Pasang APK (Android)',
    problem:
      'File v3 memakai btoa(bin) dalam satu string besar yang rawan OutOfMemoryError di WebView HP, dan wrapper APK umum belum menyediakan window.KirimNative.installApk sehingga tombol jatuh ke blob download biasa.',
    fix: 'Menggunakan bridge chunked streaming (beginSave → appendChunk → finishSave) per 192 KB ke MediaStore.Downloads + FileProvider + cek izin canRequestPackageInstalls(). Dilengkapi cache IndexedDB agar APK bisa dipasang ulang tanpa unduh ulang.',
  },
  {
    feature: 'Lokasi File',
    problem:
      'Fungsi openDownloads() di v3 memakai <iframe src="intent:..."> tersembunyi setelah await ask(...), sehingga user gesture hilang dan diblokir Chrome/WebView. Di PC, intent Android selalu gagal.',
    fix: 'Diganti dengan modal detail lokasi file: tautan <a href="intent:..."> yang diklik langsung pengguna (Android), KirimNative.openDownloads()/openFile() (APK native), dan showSaveFilePicker (PC desktop).',
  },
  {
    feature: 'Stabilitas Unduhan Blob',
    problem:
      'URL.revokeObjectURL dipanggil ganda setelah 10 detik, rawan membatalkan unduhan pada HP atau koneksi lambat.',
    fix: 'Satu siklus hidup Object URL dengan waktu tunggu aman 60 detik serta penyimpanan otomatis sementara di IndexedDB.',
  },
  {
    feature: 'Transfer P2P WebRTC',
    problem:
      'Interval polling p2pServe tidak dibersihkan saat pengguna mengganti kode ruang atau menyambung ulang.',
    fix: 'Ditambahkan pelacakan p2pTimers yang dibersihkan otomatis saat connect() atau item dihapus.',
  },
  {
    feature: 'Keamanan Link & Thumbnail',
    problem:
      'Membuka link memakai window.open dan URL thumbnail tidak divalidasi format base64 gambarnya.',
    fix: 'Menggunakan tag <a target="_blank" rel="noopener noreferrer"> dan validasi ketat pola data:image/(jpeg|png|webp|gif);base64.',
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

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Card 1: Android APK Project */}
        <article className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div>
            <div className="flex items-center gap-2.5 text-sky-600 dark:text-sky-400">
              <FolderArchive className="h-5 w-5 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Proyek APK Android v4
              </h2>
            </div>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Paket lengkap Android Kotlin berisi <span className="font-mono text-xs">MainActivity.kt</span>{' '}
              dengan bridge <span className="font-mono text-xs">KirimNative</span> chunked,{' '}
              <span className="font-mono text-xs">FileProvider</span>,{' '}
              <span className="font-mono text-xs">MediaStore.Downloads</span>, serta alur GitHub
              Actions untuk build file <span className="font-mono text-xs">.apk</span> otomatis tanpa
              Android Studio.
            </p>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Ruang aktif Anda otomatis disisipkan ke dalam <span className="font-mono">assets/index.html</span>.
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
              <span>{buildingZip ? 'Menyiapkan ZIP…' : 'Unduh Proyek APK (.zip)'}</span>
            </button>
          </div>
        </article>

        {/* Card 2: Standalone PC HTML v4 */}
        <article className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div>
            <div className="flex items-center gap-2.5 text-indigo-600 dark:text-indigo-400">
              <FileCode2 className="h-5 w-5 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                HTML Komputer (PC) v4
              </h2>
            </div>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              File HTML tunggal yang sudah diperbaiki untuk Windows, macOS, atau Linux. Tetap
              terhubung ke database dan kode ruang yang sama sehingga PC langsung menerima dan
              mengirim file ke HP (PWA maupun APK).
            </p>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Termasuk dukungan pilih folder simpan (<span className="font-mono">showSaveFilePicker</span>).
            </p>
          </div>
          <div className="mt-5">
            <button
              type="button"
              onClick={handleDownloadPcHtml}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 py-2.5 text-sm font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 transition min-h-[44px]"
            >
              <Download className="h-4 w-4 shrink-0" />
              <span>Unduh HTML PC (v4)</span>
            </button>
          </div>
        </article>

        {/* Card 3: Instant PWA Install */}
        <article className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div>
            <div className="flex items-center gap-2.5 text-emerald-600 dark:text-emerald-400">
              <Smartphone className="h-5 w-5 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Pasang Instan (PWA)
              </h2>
            </div>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Server web ini tidak memiliki Android SDK untuk mengompilasi biner{' '}
              <span className="font-mono text-xs">.apk</span> secara langsung. Sambil mem-build APK
              di atas, Anda bisa langsung memasang aplikasi ini ke layar utama HP/PC sebagai PWA
              standalone.
            </p>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Di Chrome Android: menu ⋮ → Tambahkan ke layar utama / Instal aplikasi.
            </p>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <PWAInstallButton className="w-full" />
            <button
              type="button"
              onClick={handleRunProbe}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[44px]"
            >
              <RefreshCw className="h-4 w-4 shrink-0" />
              <span>Cek API Android &amp; Browser</span>
            </button>
          </div>
        </article>
      </div>

      {/* Diagnostic Report */}
      {report && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Hasil Diagnostik API Perangkat
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Platform: {report.platform} · Mode standalone: {report.isStandalone ? 'Ya' : 'Tidak'} ·{' '}
                {report.timestamp}
              </p>
            </div>
            {report.bridges.some(
              (b) => b.name === 'KirimNative' && b.methods.includes('openInstallSettings')
            ) && (
              <button
                type="button"
                onClick={() => {
                  if (!openInstallUnknownSettings()) {
                    onToast('Buka Pengaturan HP → Aplikasi → Kirim File → Instal aplikasi tidak dikenal');
                  }
                }}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[38px]"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>Buka Izin Pasang APK</span>
              </button>
            )}
          </div>

          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                Bridge JavaScript Native
              </h4>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {report.bridges.map((b) => (
                  <div key={b.name} className="px-3.5 py-2.5 text-sm bg-slate-50/70 dark:bg-slate-950/50">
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
                        {b.status === 'Tidak ada' ? 'Tidak tersedia' : `Aktif (${b.methods.length} metode)`}
                      </span>
                    </div>
                    {b.methods.length > 0 && (
                      <p className="mt-1 font-mono text-[11px] text-slate-600 dark:text-slate-400 break-words">
                        {b.methods.join(', ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                Dukungan Fitur Sistem &amp; Browser
              </h4>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {report.webApis.map((api) => (
                  <div
                    key={api.name}
                    className="flex items-start gap-2.5 px-3.5 py-2.5 text-sm bg-slate-50/70 dark:bg-slate-950/50"
                  >
                    {api.supported ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="h-4 w-4 text-slate-400 dark:text-slate-500 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {api.name}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400">{api.note}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Evaluation & Fixes Table */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Hasil Evaluasi &amp; Perbaikan dari HTML v3
        </h3>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Berikut temuan utama dari evaluasi <span className="font-mono text-xs">Kirim-File-Sync-v3.html</span>{' '}
          dan perbaikan yang diterapkan pada versi 4 serta proyek APK Android.
        </p>

        <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
          {EVALUATION_ITEMS.map((item) => (
            <div key={item.feature} className="py-4 first:pt-2 last:pb-1 grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-3">
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {item.feature}
                </span>
              </div>
              <div className="md:col-span-4 text-sm text-slate-600 dark:text-slate-400">
                <div className="text-xs font-semibold text-amber-700 dark:text-amber-400 mb-1">
                  Masalah di v3
                </div>
                {item.problem}
              </div>
              <div className="md:col-span-5 text-sm text-slate-700 dark:text-slate-300">
                <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 mb-1">
                  Perbaikan di v4 &amp; APK
                </div>
                {item.fix}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Quick Build Steps */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Cara Cepat Membuat File .apk (Tanpa Android Studio)
        </h3>
        <ol className="mt-3 space-y-2 text-sm text-slate-700 dark:text-slate-300 list-decimal list-inside">
          <li>Klik <strong>Unduh Proyek APK (.zip)</strong> di atas lalu ekstrak.</li>
          <li>Buat repository baru (disarankan <strong>Private</strong>) di GitHub, lalu upload seluruh isi folder tersebut termasuk folder <span className="font-mono text-xs">.github/workflows</span>.</li>
          <li>Buka tab <strong>Actions → Build Android APK → Run workflow</strong>.</li>
          <li>Setelah selesai (±2–3 menit), unduh artifact <strong>KirimFile-v4-APK</strong> (<span className="font-mono text-xs">app-debug.apk</span>) lalu pasang di HP.</li>
          <li>Saat pertama kali memakai fitur <strong>Pasang APK</strong>, aktifkan izin <em>Install unknown apps</em> untuk aplikasi Kirim File.</li>
        </ol>
        <div className="mt-4 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl p-3">
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            Jaga kerahasiaan kode ruang Anda. Jangan unggah file HTML/APK yang sudah berisi kode
            ruang pribadi ke repository publik.
          </span>
        </div>
      </section>
    </div>
  );
};
