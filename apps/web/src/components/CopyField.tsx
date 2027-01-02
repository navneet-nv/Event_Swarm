import { toast } from 'sonner';
import { TextField } from './TextField';
import { Button } from './ui/button';

/** A value that has to go somewhere else, with a button for it. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success('Copied');
    } catch {
      toast.error('The browser did not allow it. Please select the text and copy it.');
    }
  };
  return (
    <div className="flex items-end gap-2">
      <TextField
        label={label}
        className="flex-1"
        readOnly
        value={value}
        onFocus={(event) => event.target.select()}
      />
      <Button variant="outline" aria-label={`Copy: ${label}`} onClick={() => void copy()}>
        Copy
      </Button>
    </div>
  );
}
