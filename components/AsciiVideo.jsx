"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";

const AA = { width: 118, height: 66 };
const FONT = { size: 5.5, lineHeight: 5.5, charWidth: 3.35 };
const CANVAS_W = Math.round(AA.width * FONT.charWidth);
const CANVAS_H = Math.round(AA.height * FONT.lineHeight);

function getAalib() {
  return typeof window !== "undefined" ? window.aalib : null;
}

export function AsciiVideo({ src = "/videoplayback.mp4", className = "", tapClassName = "" }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const subRef = useRef(null);
  const [ready, setReady] = useState(() => Boolean(getAalib()));
  const [needsTap, setNeedsTap] = useState(false);

  const markReady = useCallback(() => {
    if (getAalib()) setReady(true);
  }, []);

  const startPipeline = useCallback(async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const aalib = getAalib();

    if (!video || !canvas || !aalib) return;

    subRef.current?.unsubscribe?.();
    subRef.current = null;

    canvas.width = CANVAS_W;
    canvas.height = CANVAS_H;

    // Subscribe before play — aalib listens for the "play" event.
    subRef.current = aalib.read.video
      .fromVideoElement(video, { autoplay: false })
      .map(aalib.filter.contrast(1.12))
      .map(aalib.filter.brightness(8))
      .map(aalib.aa({ width: AA.width, height: AA.height, colored: true }))
      .map(
        aalib.render.canvas({
          el: canvas,
          width: CANVAS_W,
          height: CANVAS_H,
          fontSize: FONT.size,
          lineHeight: FONT.lineHeight,
          charWidth: FONT.charWidth,
          fontFamily: "IBM Plex Mono, ui-monospace, monospace",
          background: "#090a0b",
          color: "#8cc6dd",
        }),
      )
      .subscribe();

    video.muted = true;
    video.loop = true;
    video.playsInline = true;

    if (!video.paused) video.pause();
    video.currentTime = 0;

    try {
      await video.play();
      setNeedsTap(false);
    } catch {
      setNeedsTap(true);
    }
  }, []);

  useEffect(() => {
    if (!ready) return;

    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;

    const boot = () => {
      if (!cancelled) startPipeline();
    };

    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      boot();
    } else {
      video.addEventListener("canplay", boot, { once: true });
    }

    return () => {
      cancelled = true;
      video.removeEventListener("canplay", boot);
      subRef.current?.unsubscribe?.();
      subRef.current = null;
      video.pause();
    };
  }, [ready, src, startPipeline]);

  return (
    <>
      <Script src="/aalib.js" strategy="afterInteractive" onLoad={markReady} onReady={markReady} />
      <video
        ref={videoRef}
        src={src}
        muted
        playsInline
        loop
        preload="auto"
        aria-hidden="true"
        tabIndex={-1}
      />
      <canvas ref={canvasRef} className={className} width={CANVAS_W} height={CANVAS_H} aria-hidden="true" />
      {needsTap && (
        <button type="button" className={tapClassName} onClick={startPipeline}>
          Tap to play
        </button>
      )}
    </>
  );
}
