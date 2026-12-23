import { Kbd, Modal, Table } from '@mantine/core';

export default function ShortcutsHelp({
  rows,
  onClose,
}: {
  rows: readonly [string, string][];
  onClose: () => void;
}) {
  return (
    <Modal opened onClose={onClose} title="Keyboard shortcuts">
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
