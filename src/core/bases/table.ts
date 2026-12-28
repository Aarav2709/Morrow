// a view as plain rows of words, to go on in another app
import type { BaseColumn, BaseRow } from './run';
import { display, isProblem } from './values';

export const viewTable = (columns: BaseColumn[], rows: BaseRow[]): string[][] => [
  columns.map((column) => column.label),
  ...rows.map((row) =>
    columns.map(({ id }) => {
      const value = row.value(id);
      return isProblem(value) ? '' : display(value);
    }),
  ),
];

export const tableToCsv = (table: string[][]): string =>
  table
    .map((row) =>
      row.map((cell) => (/[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(','),
    )
    .join('\r\n') + '\r\n';

export function tableToMarkdown([head = [], ...rows]: string[][]): string {
  const line = (cells: string[]) =>
    `| ${cells.map((cell) => cell.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')).join(' | ')} |`;
  return `${[line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n')}\n`;
}

const escaped = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');

// what a spreadsheet or a page takes for a table when it is pasted there
export function tableToHtml([head = [], ...rows]: string[][]): string {
  const line = (cells: string[], tag: 'th' | 'td') =>
    `<tr>${cells.map((cell) => `<${tag}>${escaped(cell)}</${tag}>`).join('')}</tr>`;
  return `<table><thead>${line(head, 'th')}</thead><tbody>${rows.map((row) => line(row, 'td')).join('')}</tbody></table>`;
}
