"""Spreadsheet formula guard shared by the CSV export and import paths.

Export prefixes a single quote to any cell a spreadsheet would evaluate as a
formula (OWASP "CSV injection"); import removes exactly that one quote again so
`export -> import` returns the original value. Both directions read the same
`FORMULA_PREFIXES` constant so they can never drift apart.
"""

from __future__ import annotations

# Leading characters Excel / LibreOffice / Google Sheets interpret as the
# start of a formula. `\t` and `\r` are included because spreadsheets strip
# them and evaluate what follows.
FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")

FORMULA_GUARD = "'"


def guard_cell(value: str) -> str:
    """Export side: neutralise a cell that would be read as a formula."""
    if value and value.startswith(FORMULA_PREFIXES):
        return FORMULA_GUARD + value
    return value


def unguard_cell(value: str) -> str:
    """Import side: drop one guard quote, only when it protects a formula.

    `'abc` is a legitimate value and stays untouched; `'-core` and `'=1+2`
    were produced by `guard_cell` and lose their single leading quote.
    """
    if len(value) > 1 and value[0] == FORMULA_GUARD and value[1] in FORMULA_PREFIXES:
        return value[1:]
    return value
