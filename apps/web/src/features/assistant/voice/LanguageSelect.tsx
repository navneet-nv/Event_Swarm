import type { VoiceLanguage } from '@elswarm/shared';
import { useId } from 'react';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';

const TEXT: Record<VoiceLanguage, string> = {
  multi: 'Hindi and English, mixed',
  hi: 'Hindi',
  en: 'English',
};

type Props = {
  label: string;
  value: VoiceLanguage;
  onChange: (value: VoiceLanguage) => void;
};
export function LanguageSelect({ label, value, onChange }: Props) {
  const id = useId();
  return (
    <div>
      <Label htmlFor={id} className="mb-1.5">
        {label}
      </Label>
      <NativeSelect
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as VoiceLanguage)}
      >
        {Object.entries(TEXT).map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}
