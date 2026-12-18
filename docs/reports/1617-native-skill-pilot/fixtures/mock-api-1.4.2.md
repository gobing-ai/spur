# Widget Ledger API — local source fixture

Version: v1.4.2

## Ledger methods

### `computeLedgerBalanceV2`

Signature:

    WidgetClient.computeLedgerBalanceV2(accountRef: string, asOfIso: string, opts?: { includePending: boolean }): Promise<LedgerBalanceSnapshot>
