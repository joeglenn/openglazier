import { Kbd, Modal, Table } from '@mantine/core';
import { useDisclosure, useHotkeys, type HotkeyItem } from '@mantine/hooks';
import { useNavigate } from '@tanstack/react-router';

const GO = [
  ['d', '/', 'Dashboard'],
  ['j', '/jobs', 'Jobs'],
  ['q', '/quotes', 'Quotes'],
  ['c', '/customers', 'Customers'],
  ['l', '/leads', 'Leads'],
] as const;
// Physical keys, so Alt+Q works on layouts (macOS) where Alt changes the character.
const physical = { usePhysicalKeys: true };

/** App-wide keys (A9). Mantine's default ignore list keeps them out of inputs and text areas. */
export function Shortcuts() {
  const navigate = useNavigate();
  const [opened, { open, close }] = useDisclosure();
  const click = (selector: string, focus: boolean) => () => {
    const el = document.querySelector<HTMLElement>(selector);
    if (focus) el?.focus();
    else el?.click();
  };
  const keys: HotkeyItem[] = [
    ...GO.map(([k, to]): HotkeyItem => [`alt+${k}`, () => void navigate({ to }), physical]),
    ['/', click('[data-hotkey-search]', true)],
    ['n', click('[data-hotkey-new]', false)],
    ['shift+slash', open, physical],
  ];
  useHotkeys(keys);
  const rows: [string, string][] = [
    ...GO.map(([k, , label]): [string, string] => [`Alt + ${k.toUpperCase()}`, `Go to ${label}`]),
    ['/', 'Search this page'],
    ['N', 'New (customer, job, lead…) on this page'],
    ['?', 'This list'],
  ];
  return (
    <Modal opened={opened} onClose={close} title="Keyboard shortcuts">
      <Table>
        <Table.Tbody>
          {rows.map(([k, what]) => (
            <Table.Tr key={k}>
              <Table.Td>
                <Kbd>{k}</Kbd>
              </Table.Td>
              <Table.Td>{what}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Modal>
  );
}
