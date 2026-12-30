# local-statement-parser

Read a US brokerage positions CSV or pasted ticker and balance rows in a dedicated browser worker. This package contains the parser and its tests. The separate [fee engine](https://github.com/ethicalscaler/fiduciary-fee-audit) performs the calculations.

## Try it

Use Bun 1.5 with a current Node.js runtime for the Vitest command.

```sh
bun install --frozen-lockfile
bun run typecheck
bun run build
bun test
bun run test
```

The build creates `public/statement-parser.worker.js`. Serve this single file from your own origin with a JavaScript content type and the following HTTP response header **on the worker script**.

```http
Content-Security-Policy: default-src 'none'; script-src 'self'; connect-src 'none';
```

The parent page must allow same-origin workers. Start the worker when your page loads. After it signals readiness, disconnect the network and submit the example rows. Check DevTools for requests during parsing.

```js
const worker = new Worker("/statement-parser.worker.js");
worker.onmessage = ({ data }) => {
  if (data.ready) {
    worker.postMessage({ text: "VOO 45000 0.03%\nQQQ 25000" });
    return;
  }
  if (data.ok) {
    // Display data.holdings, data.skipped and data.cash locally.
  } else {
    // Show data.error. It contains no input fragments or filenames.
  }
};
```

To parse a selected file, send `{ file: selectedFile }` instead of text. Send one request at a time. Terminate the worker and clear the page's inputs and results when finished. The parser sends one ready message, followed by one reply per import.

## What it reads

Use a **current USD positions snapshot** or paste uppercase symbols with balances. Limit input to UTF-8, 2 MiB and 100 positions. The parser also limits separator counts to bound memory use. It reads CSV and tab-separated columns. Quote values that contain commas in CSV.

| Input | Example columns |
| --- | --- |
| Vanguard-style | Symbol, Shares, Share Price, Total Value |
| Fidelity-style | Symbol, Last Price, Current Value |
| Schwab-style | Symbol, Qty (Quantity), Price, Mkt Val (Market Value) |
| Interactive Brokers | Open Positions summary rows with Symbol, Currency and Value |
| Robinhood-style positions | Instrument, Quantity and Price, or Instrument and Equity |
| Quick paste | `VOO 45000` or `PLANAA,12000,0.50%` |

The tests use synthetic rows. Broker formats vary. [Robinhood's account activity CSV](https://robinhood.com/us/en/support/articles/reports-and-statements/) lists transactions, which cannot be treated as current holdings. Paste positions when a compatible snapshot is unavailable. This version does not process PDFs, Indian consolidated account statements, other currencies, short positions or trade history.

The parser takes market value first. If missing, it can multiply positive shares by a positive price. Values without a currency are assumed to be USD. Expense ratios are optional **percentage points**. Both `0.03` and `0.03%` return the fraction `0.0003`. Missing fees return `null`. The caller should let users review balances, symbols and fees before calculations.

## What leaves the worker

Each accepted row contains only a generated `id`, `ticker`, `marketValue` and `expenseRatio`. The `cash` count covers recognized cash and sweep rows. The `skipped` count covers other rejected rows within the processed table or pasted list. Headers, preambles and unrelated statement sections may be ignored. Repeated positions remain separate. This version does not return dates or share counts, or reconcile statement totals.

The parser discards free-form names, addresses, descriptions, filenames and account fields. It accepts one to six uppercase letters and an optional share-class suffix in the symbol slot. A short uppercase name entered as a symbol can resemble a ticker. A number entered as a balance can resemble an account number. Use the expected columns and review the result locally. Treat both inputs and outputs as sensitive.

The build pins and verifies Papa Parse before including only its synchronous tokenizer. It excludes the URL downloader and browser worker helpers. The tests run the bundled worker with a local message channel and no network globals. These checks cover the parser. The host page, its scripts and browser extensions have their own access to user inputs. Do not put private data into logs, analytics, URLs or persistent storage.

**Never attach a real statement to [an issue](https://github.com/ethicalscaler/local-statement-parser/issues).** Share only invented examples with the same header layout.

## License

MIT. © 2026 Ethical Scaler Private Limited. The generated worker includes the Papa Parse MIT notice.

For education only. This software provides no investment, tax or legal advice.
