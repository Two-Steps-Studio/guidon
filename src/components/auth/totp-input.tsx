import { Input } from "@/components/ui/input";

/** Six digits from an authenticator app; a code pasted with a space keeps only its digits. */
export function TotpInput({ id, value, onChange }: { id: string; value: string; onChange: (code: string) => void }) {
  return (
    <Input
      id={id}
      value={value}
      onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 6))}
      autoComplete="one-time-code"
      inputMode="numeric"
      pattern="[0-9]{6}"
      placeholder="123456"
      className="font-mono tracking-[0.3em]"
      autoFocus
      required
    />
  );
}
