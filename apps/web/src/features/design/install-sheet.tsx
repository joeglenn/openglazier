import { Button, Textarea } from '@mantine/core';
import { installSheetUrl } from './api.js';

/** The installers' notes (saved with the design) and its printable install sheet. */
export function InstallSheet({
  notes,
  onNotes,
  designId,
}: {
  notes: string;
  onNotes: (notes: string) => void;
  /** The saved design's id, or null while the sheet would be out of date. */
  designId: string | null;
}) {
  return (
    <>
      <Textarea
        label="Installation notes"
        description="Printed on the install sheet."
        autosize
        minRows={2}
        maxLength={4000}
        value={notes}
        onChange={(e) => {
          onNotes(e.currentTarget.value);
        }}
      />
      <Button
        variant="default"
        component="a"
        href={designId === null ? undefined : installSheetUrl(designId)}
        target="_blank"
        rel="noreferrer"
        disabled={designId === null}
      >
        Install sheet (PDF)
      </Button>
    </>
  );
}
