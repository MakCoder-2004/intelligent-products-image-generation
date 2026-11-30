type Cell = string | number | null | undefined;

export function csvRow(cells: readonly Cell[]) {
  return cells.map((cell) => {
    let value = String(cell ?? "");
    // Keep user-entered values as text when opened in spreadsheet software.
    if (typeof cell === "string" && /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(value)) value = "'" + value;
    return /[,\r\n"]/u.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
  }).join(",") + "\r\n";
}
