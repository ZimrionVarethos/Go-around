/* eslint-disable @next/next/no-img-element */
'use client';

import { useState } from 'react';
import {
  ImageIcon,
  MagnifyingGlassPlusIcon,
  PlugChargingIcon,
  ReceiptIcon,
  WifiHighIcon,
  XIcon,
} from '@phosphor-icons/react';
import { AdminTicketItem } from '@/lib/admin-store';

interface TicketDetailModalProps {
  ticket: AdminTicketItem | null;
  noteInput: string;
  setNoteInput: (val: string) => void;
  onClose: () => void;
  onSaveNote: () => void;
}

interface EvidencePhotoItem {
  key: string;
  label: string;
  src: string;
  icon: 'plug' | 'wifi' | 'menu';
}

export function TicketDetailModal({
  ticket,
  noteInput,
  setNoteInput,
  onClose,
  onSaveNote,
}: TicketDetailModalProps) {
  const [lightboxImage, setLightboxImage] = useState<EvidencePhotoItem | null>(null);

  if (!ticket) return null;

  const evidencePhotos: EvidencePhotoItem[] = [];
  if (ticket.evidenceColokan) {
    evidencePhotos.push({
      key: 'colokan',
      label: 'Foto Fisik / Colokan',
      src: ticket.evidenceColokan,
      icon: 'plug',
    });
  }
  if (ticket.evidenceSpeedtest) {
    evidencePhotos.push({
      key: 'speedtest',
      label: 'Screenshot Speedtest Wi-Fi',
      src: ticket.evidenceSpeedtest,
      icon: 'wifi',
    });
  }
  if (ticket.evidenceMenu) {
    evidencePhotos.push({
      key: 'menu',
      label: 'Foto Menu / Struk',
      src: ticket.evidenceMenu,
      icon: 'menu',
    });
  }

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-xs animate-in fade-in"
          onClick={onClose}
        />
        <div className="relative z-10 w-full max-w-xl max-h-[90dvh] flex flex-col bg-white rounded-2xl border border-[#E2E5DF] shadow-tinted-teal overflow-hidden animate-in zoom-in-95 duration-200">
          {/* Header */}
          <div className="px-5 py-4 border-b border-[#E2E5DF] bg-[#F8F9F7] flex items-center justify-between shrink-0">
            <div className="min-w-0 pr-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-xs font-bold text-text-800 tabular-nums bg-white border border-[#E2E5DF] px-2 py-0.5 rounded">
                  {ticket.id}
                </span>
                <span className="text-xs font-semibold text-text-600 truncate">
                  {ticket.category}
                </span>
              </div>
              <h3 className="text-base font-bold text-text-950 mt-1 tracking-tight">
                Detail Laporan &amp; Catatan Tindak Lanjut
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-text-400 hover:text-text-700 hover:bg-[#F0F2EE] transition-colors cursor-pointer tactile-press shrink-0"
              aria-label="Tutup modal detail laporan"
            >
              <XIcon size={16} weight="bold" />
            </button>
          </div>

          {/* Scrollable Body */}
          <div className="p-5 space-y-4 overflow-y-auto flex-1">
            <div>
              <label className="text-[11px] font-semibold text-text-600 uppercase tracking-wider">
                Lokasi Tempat Nugas
              </label>
              <p className="text-sm font-bold text-text-950 mt-0.5">
                {ticket.cafeName}{' '}
                <span className="font-normal text-text-500">({ticket.location})</span>
              </p>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-text-600 uppercase tracking-wider">
                Deskripsi Laporan Fasilitas
              </label>
              <p className="text-xs text-text-800 bg-[#F5F6F3] p-3 rounded-lg border border-[#E2E5DF] mt-1 leading-relaxed">
                {ticket.description}
              </p>
              <p className="text-[11px] text-text-500 tabular-nums mt-1.5">
                Dilaporkan {ticket.timeAgo} · Pelapor: {ticket.reportedBy}
              </p>
            </div>

            {/* Uploaded Field Evidence Photos */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-text-600 uppercase tracking-wider flex items-center gap-1.5">
                  <ImageIcon size={14} weight="duotone" className="text-[#005B54]" />
                  <span>Bukti Foto Lapangan ({evidencePhotos.length})</span>
                </label>
                {evidencePhotos.length > 0 && (
                  <span className="text-[10.5px] text-text-500">
                    Klik foto untuk memperbesar
                  </span>
                )}
              </div>

              {evidencePhotos.length > 0 ? (
                <div
                  className={`mt-2 grid gap-2.5 ${
                    evidencePhotos.length === 1
                      ? 'grid-cols-1'
                      : evidencePhotos.length === 2
                      ? 'grid-cols-1 sm:grid-cols-2'
                      : 'grid-cols-1 sm:grid-cols-3'
                  }`}
                >
                  {evidencePhotos.map((photo) => (
                    <button
                      key={photo.key}
                      type="button"
                      onClick={() => setLightboxImage(photo)}
                      className="group relative flex flex-col overflow-hidden rounded-xl border border-[#E2E5DF] bg-[#F8F9F7] text-left transition-all hover:border-[#005B54] hover:shadow-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#005B54]"
                    >
                      <div className="relative w-full h-40 sm:h-36 bg-slate-100 overflow-hidden">
                        <img
                          src={photo.src}
                          alt={photo.label}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition-colors flex items-center justify-center">
                          <span className="opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-bold text-[#005B54] shadow-xs">
                            <MagnifyingGlassPlusIcon size={13} weight="bold" />
                            Perbesar
                          </span>
                        </div>
                      </div>
                      <div className="px-2.5 py-2 bg-white border-t border-[#E2E5DF] flex items-center gap-1.5 text-[11px] font-semibold text-text-800">
                        {photo.icon === 'plug' ? (
                          <PlugChargingIcon size={14} weight="duotone" className="text-[#005B54] shrink-0" />
                        ) : photo.icon === 'wifi' ? (
                          <WifiHighIcon size={14} weight="bold" className="text-[#005B54] shrink-0" />
                        ) : (
                          <ReceiptIcon size={14} weight="duotone" className="text-[#005B54] shrink-0" />
                        )}
                        <span className="truncate">{photo.label}</span>
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-dashed border-[#D6DBD3] bg-[#F8F9F7] px-3 py-2.5 text-xs text-text-500">
                  <ImageIcon size={16} weight="duotone" className="text-text-400 shrink-0" />
                  <span>Tidak ada bukti foto yang dilampirkan pada laporan ini.</span>
                </div>
              )}
            </div>

            <div>
              <label className="text-[11px] font-semibold text-text-700 uppercase tracking-wider">
                Catatan Verifikasi Admin
              </label>
              <textarea
                rows={3}
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Tuliskan hasil verifikasi lapangan atau pembaruan atribut fasilitas..."
                className="w-full mt-1.5 p-3 text-xs bg-white border border-[#E2E5DF] rounded-lg text-text-900 placeholder:text-text-500 focus:outline-none focus:border-[#005B54] transition-all"
              />
            </div>
          </div>

          {/* Footer */}
          <div className="px-5 py-3.5 bg-[#F8F9F7] border-t border-[#E2E5DF] flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-semibold text-text-700 hover:bg-[#F0F2EE] rounded-lg transition-colors cursor-pointer tactile-press"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={onSaveNote}
              className="px-4 py-2 bg-[#005B54] hover:bg-[#004741] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer shadow-2xs tactile-press"
            >
              Simpan &amp; Validasi
            </button>
          </div>
        </div>
      </div>

      {/* Fullscreen Lightbox Preview */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-in fade-in"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-w-4xl w-full flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between text-white px-1">
              <span className="text-xs sm:text-sm font-bold">
                {lightboxImage.label} — {ticket.cafeName} ({ticket.id})
              </span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Tutup preview foto"
              >
                <XIcon size={18} weight="bold" />
              </button>
            </div>
            <img
              src={lightboxImage.src}
              alt={lightboxImage.label}
              className="max-h-[82dvh] w-auto max-w-full rounded-xl object-contain bg-black/40 border border-white/15 shadow-2xl"
            />
          </div>
        </div>
      )}
    </>
  );
}
