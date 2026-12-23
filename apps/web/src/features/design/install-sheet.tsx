import { Button, Textarea } from '@mantine/core';
import { installSheetUrl } from './api.js';
import type { Draft } from './designer-shell.js';

/** The installers' notes (saved with the design) and its printable install sheet. */
export function InstallSheet<I>({ d }: { d: Draft<I> }) {
  const { saved, dirty } = d;
  return (
    <>
      <Textarea
        label="Installation notes"
        description="Printed on the install sheet."
        autosize
        minRows={2}
        maxLength={4000}
        value={d.installNotes}
        onChange={(e) => {
          d.setInstallNotes(e.currentTarget.value);
        }}
      />
      <Button
        variant="default"
        component="a"
        href={saved ? installSheetUrl(saved.design.id) : undefined}
        target="_blank"
        rel="noreferrer"
        disabled={!saved || dirty}
      >
        Install sheet (PDF)
      </Button>
    </>
  );
}
