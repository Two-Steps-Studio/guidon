"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { BRAND_COLORS } from "@/lib/brand-colors";
import { hexToHsl, hslToHex, type Hsl } from "@/lib/color";
import { cn } from "@/lib/utils";
import { LABEL_COLORS } from "@/lib/work/label-presets";

const SWATCHES = [BRAND_COLORS.blue, ...LABEL_COLORS];
const FALLBACK: Hsl = { h: 215, s: 16, l: 47 };

const SLIDER = cn(
  "h-3 w-full cursor-pointer appearance-none rounded-full border border-border outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover",
  "[&::-webkit-slider-thumb]:size-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-(--thumb) [&::-webkit-slider-thumb]:shadow-md",
  "[&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-(--thumb) [&::-moz-range-thumb]:shadow-md",
);

/** Ready colours, sliders for any other, and the hex value. The trigger is a swatch of `value` (`className` sizes it). */
export function ColorPicker({ value, onChange, label, className }: {
  value: string | null;
  onChange: (color: string) => void;
  label: string;
  className?: string;
}) {
  const t = useTranslations("colorPicker");
  const [draft, setDraft] = useState<Hsl>(FALLBACK);
  const [typed, setTyped] = useState<string | null>(null);
  // The sliders' own position while it still names `value`: grey has no hue, and hex rounds.
  const hsl = value && hslToHex(draft) === value.toLowerCase() ? draft : (hexToHsl(value ?? "") ?? draft);
  const slide = (change: Partial<Hsl>) => {
    const next = { ...hsl, ...change };
    setDraft(next);
    setTyped(null);
    onChange(hslToHex(next));
  };
  const at = (change: Partial<Hsl>) => {
    const { h, s, l } = { ...hsl, ...change };
    return `hsl(${h} ${s}% ${l}%)`;
  };
  const sliders = [
    { key: "h", max: 360, name: t("hue"), track: [0, 60, 120, 180, 240, 300, 360].map((h) => `hsl(${h} 90% 55%)`), thumb: `hsl(${hsl.h} 90% 55%)` },
    { key: "s", max: 100, name: t("saturation"), track: [at({ s: 0 }), at({ s: 100 })], thumb: at({}) },
    { key: "l", max: 100, name: t("lightness"), track: [at({ l: 0 }), at({ l: 50 }), at({ l: 100 })], thumb: at({}) },
  ] as const;

  return (
    <Popover onOpenChange={() => setTyped(null)}>
      <PopoverTrigger
        type="button"
        aria-label={label}
        title={label}
        className={cn("shrink-0 cursor-pointer rounded-lg border border-border outline-none transition-shadow hover:ring-2 hover:ring-ring/40 focus-visible:ring-2 focus-visible:ring-ring", className)}
        style={value ? { backgroundColor: value } : undefined}
      />
      <PopoverContent aria-label={label} className="w-64 space-y-4">
        <div role="group" aria-label={t("ready")} className="grid grid-cols-5 gap-2">
          {SWATCHES.map((color) => {
            const selected = value?.toLowerCase() === color.toLowerCase();
            return (
              <button
                key={color}
                type="button"
                aria-label={t("pick", { color })}
                aria-pressed={selected}
                onClick={() => { setTyped(null); onChange(color); }}
                className="flex h-9 cursor-pointer items-center justify-center rounded-md outline-none ring-offset-2 ring-offset-popover transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-foreground"
                style={{ backgroundColor: color }}
              >
                {selected && <Check className="size-4 text-white drop-shadow" aria-hidden />}
              </button>
            );
          })}
        </div>
        <div className="space-y-3">
          {sliders.map(({ key, max, name, track, thumb }) => (
            <input
              key={key}
              type="range"
              min={0}
              max={max}
              value={hsl[key]}
              onChange={(event) => slide({ [key]: Number(event.target.value) })}
              aria-label={name}
              title={name}
              className={cn(SLIDER, "block")}
              style={{ backgroundImage: `linear-gradient(to right, ${track.join(", ")})`, "--thumb": thumb } as React.CSSProperties}
            />
          ))}
        </div>
        <Input
          value={typed ?? value ?? ""}
          onChange={(event) => {
            setTyped(event.target.value);
            if (hexToHsl(event.target.value)) onChange(event.target.value);
          }}
          aria-label={t("hex")}
          placeholder="#0066ff"
          maxLength={7}
          spellCheck={false}
          className="h-9 font-mono text-sm"
        />
      </PopoverContent>
    </Popover>
  );
}
