"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Maximize, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";

function clock(seconds: number): string {
  const whole = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  return `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(whole % 60)}`;
}

/** Plays an attached video or sound with Guidon's own controls. */
export function MediaPlayer({ kind, src, label }: { kind: "video" | "audio"; src: string; label: string }) {
  const t = useTranslations("mediaPlayer");
  const frame = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  // Infinity until known: recordings made in the browser carry no length.
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [failed, setFailed] = useState(false);

  const toggle = () => {
    if (media.current?.paused) void media.current.play().catch(() => {});
    else media.current?.pause();
  };
  const Media = kind;

  return (
    <div ref={frame} className={cn("w-full", kind === "video" && "flex flex-col bg-black fullscreen:h-full")}>
      <Media
        ref={media}
        src={src}
        aria-label={label}
        playsInline={kind === "video" || undefined}
        preload="metadata"
        onClick={toggle}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onDurationChange={(event) => setDuration(event.currentTarget.duration)}
        onVolumeChange={(event) => { setVolume(event.currentTarget.volume); setMuted(event.currentTarget.muted); }}
        onError={() => setFailed(true)}
        className={kind === "video" ? "mx-auto max-h-[60vh] min-h-0 max-w-full flex-1 cursor-pointer in-[:fullscreen]:max-h-none" : "hidden"}
      />
      {failed ? (
        <p role="alert" className="bg-card p-4 text-center text-sm text-destructive">{t("failed")}</p>
      ) : (
        <div className="flex items-center gap-2 border-t border-border bg-card px-3 py-2 text-card-foreground">
          <Button type="button" variant="ghost" size="icon" onClick={toggle} aria-label={t(playing ? "pause" : "play")}>
            {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
          </Button>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{clock(time)} / {clock(duration)}</span>
          <Slider
            aria-label={t("seek")}
            aria-valuetext={clock(time)}
            className="min-w-0 flex-1"
            max={Number.isFinite(duration) ? duration : 0}
            step="any"
            value={time}
            disabled={!Number.isFinite(duration) || duration === 0}
            onChange={(event) => { if (media.current) media.current.currentTime = Number(event.target.value); setTime(Number(event.target.value)); }}
          />
          <Button type="button" variant="ghost" size="icon" onClick={() => { if (media.current) media.current.muted = !muted; }} aria-label={t(muted ? "unmute" : "mute")}>
            {muted || volume === 0 ? <VolumeX className="size-4" aria-hidden /> : <Volume2 className="size-4" aria-hidden />}
          </Button>
          {/* iOS sets the volume only with its buttons; on a phone the row has no room for it anyway. */}
          <Slider
            aria-label={t("volume")}
            className="hidden w-20 sm:block"
            max={1}
            step="0.05"
            value={muted ? 0 : volume}
            onChange={(event) => { if (media.current) { media.current.volume = Number(event.target.value); media.current.muted = false; } }}
          />
          {kind === "video" && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("fullscreen")}
              onClick={() => {
                if (document.fullscreenElement) void document.exitFullscreen();
                else if (frame.current?.requestFullscreen) void frame.current.requestFullscreen();
                // iPhone: only the video itself can go full screen.
                else (media.current as { webkitEnterFullscreen?: () => void } | null)?.webkitEnterFullscreen?.();
              }}
            >
              <Maximize className="size-4" aria-hidden />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
