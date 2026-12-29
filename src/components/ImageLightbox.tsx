import React, { useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, X, ZoomIn, ZoomOut } from "lucide-react";
import { useAppStore } from "../store/appStore";
import { getDirectImageFallbackUrl } from "../utils/format";
import { BiliImage } from "./BiliImage";

interface Props {
  images: string[];
  initialIndex: number;
  onClose: () => void;
}

export const ImageLightbox: React.FC<Props> = ({ images, initialIndex, onClose }) => {
  const proxyInfo = useAppStore((s) => s.proxyInfo);
  const [idx, setIdx] = useState(initialIndex);
  const [scale, setScale] = useState(1);

  if (!images.length) return null;

  const currentUrl = images[idx] || "";
  const safeDirectUrl = getDirectImageFallbackUrl(currentUrl);

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center p-6 select-none"
      onClick={onClose}
    >
      <div
        className="absolute top-4 right-5 flex items-center gap-2 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => setScale((s) => Math.min(3, Number((s + 0.25).toFixed(2))))}
          className="p-2 rounded-lg bg-white/10 hover:bg-white/20"
          title="放大"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.25).toFixed(2))))}
          className="p-2 rounded-lg bg-white/10 hover:bg-white/20"
          title="缩小"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        {safeDirectUrl && (
          <a
            href={safeDirectUrl}
            target="_blank"
            rel="noreferrer"
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20"
            title="查看原图"
          >
            <ExternalLink className="w-4 h-4" />
          </a>
        )}
        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-lg bg-white/10 hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)] transition-colors"
          title="关闭"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div
        className="relative max-w-[90vw] max-h-[82vh] flex items-center justify-center overflow-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <BiliImage
          src={currentUrl}
          proxyInfo={proxyInfo}
          fallbackType="cover"
          alt="评论大图"
          style={{ transform: `scale(${scale})` }}
          className="max-w-full max-h-[80vh] object-contain rounded-lg transition-transform duration-150"
        />
      </div>

      {images.length > 1 && (
        <div
          className="mt-4 flex items-center gap-4 text-white text-xs"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              setScale(1);
              setIdx((i) => (i - 1 + images.length) % images.length);
            }}
            className="p-2 rounded-full bg-white/15 hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)] transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span>
            {idx + 1} / {images.length}
          </span>
          <button
            type="button"
            onClick={() => {
              setScale(1);
              setIdx((i) => (i + 1) % images.length);
            }}
            className="p-2 rounded-full bg-white/15 hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)] transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
