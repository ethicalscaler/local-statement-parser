import Papa from "papaparse";

export interface Position {
  id: string;
  ticker: string;
  marketValue: number;
  /** A fraction, e.g. 0.0003 for three basis points. */
  expenseRatio: number | null;
}

export interface ParseResult {
  holdings: Position[];
  skipped: number;
  cash: number;
}

export type ParseRequest = { file: File } | { text: string };
export type ParseReply =
  ({ ok: true } & ParseResult) | { ok: false; error: string };

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_POSITIONS = 100;
const LIMIT = "Use a UTF-8 CSV or paste up to 100 positions (2 MB maximum).";
const UNSUPPORTED =
  "Use a USD positions snapshot, not a transaction history. Or paste rows such as VOO 45000 0.03%.";
const MALFORMED =
  "Check the CSV quoting and UTF-8 encoding, or paste ticker and balance rows.";

class InputError extends Error {}

const normalize = (label: string) =>
  label.toLowerCase().replace(/[^a-z0-9]/g, "");
const symbolHeaders = [
  "symbol",
  "ticker",
  "tickersymbol",
  "securitysymbol",
  "instrument",
  "fundsymbol",
  "stocksymbol",
];
const tradeHeaders = new Set([
  "activitydate",
  "processdate",
  "transcode",
  "transactioncode",
  "transactiontype",
  "transactiondate",
  "tradedate",
  "tradeprice",
  "settlementdate",
  "action",
  "proceeds",
  "buysell",
]);
const valueHeaders = [
  "marketvalue",
  "currentvalue",
  "mktval",
  "mktvalue",
  "mktvalmarketvalue",
  "currentmarketvalue",
  "positionvalue",
  "mostrecentvalue",
  "totalvalue",
  "equity",
  "value",
  "balance",
  "dollaramount",
  "amount",
];
const quantityHeaders = [
  "quantity",
  "shares",
  "qty",
  "qtyquantity",
  "quantityshares",
  "sharesowned",
  "sharequantity",
  "numberofshares",
  "units",
  "position",
];
const priceHeaders = [
  "lastprice",
  "shareprice",
  "price",
  "marketprice",
  "closeprice",
  "last",
  "markprice",
  "currentprice",
  "pricepershare",
  "priceprice",
];
const feeHeaders = [
  "netexpenseratio",
  "expenserationet",
  "expenseratio",
  "annualexpenseratio",
  "er",
];
// Never treat a file of identifiers or transactions as a list of pasted tickers.
const privateHeaders = new Set([
  "name",
  "firstname",
  "lastname",
  "fullname",
  "owner",
  "client",
  "address",
  "streetaddress",
  "email",
  "phone",
  "account",
  "accountnumber",
  "accountname",
  "acct",
  "acctnumber",
  "ssn",
  "socialsecuritynumber",
  "taxid",
]);
const cashSymbols = new Set([
  "USD",
  "CASH",
  "FCASH",
  "SPAXX",
  "FDRXX",
  "FZFXX",
  "SWVXX",
  "SNVXX",
  "VMFXX",
  "VUSXX",
  "CASH & CASH INVESTMENTS",
  "CASH AND CASH INVESTMENTS",
]);

function columns(row: string[]) {
  const headers = row.map(normalize);
  const index = (...aliases: string[]) => {
    for (const name of aliases) {
      const at = headers.indexOf(name);
      if (at >= 0) return at;
    }
    return -1;
  };
  const symbol = index(...symbolHeaders);
  if (symbol < 0) return undefined;
  // An unsupported symbol table is still a header. Never interpret its body as quick paste.
  // Do not fall back to shares × price when the export labels values in a foreign currency.
  if (
    row.some((field) => /[€£₹¥₩₽]/.test(field)) ||
    headers.some((key) =>
      /(?:value|amount|price|balance|equity|mktval)(?:eur|cad|inr|aud|gbp|jpy|cny|nzd|sgd|hkd|krw|chf|mxn|brl)$/.test(key)
    )
  )
    return null;
  const ib = headers[0] === "openpositions" && headers[1] === "header";
  const usdFields = (names: string[]) =>
    index(...names.flatMap((name) => [name, name + "usd", "usd" + name]));
  const value = usdFields(valueHeaders);
  const quantity = index(...quantityHeaders);
  const price = usdFields(priceHeaders);
  if (
    (headers[1] === "header" && !ib) ||
    headers.some((key) => tradeHeaders.has(key)) ||
    (value < 0 && (quantity < 0 || price < 0))
  )
    return null;
  return {
    ib,
    symbol,
    value,
    quantity,
    price,
    width: row.length,
    fee: index(...feeHeaders),
    currency: index(
      "currency",
      "currencycode",
      "currencyprimary",
      "tradecurrency",
      "localcurrency",
    ),
    description: index(
      "description",
      "securityname",
      "investmentname",
      "fundname",
      "name",
    ),
    kind: index("assetcategory", "securitytype", "assetclass"),
    discriminator: index("datadiscriminator"),
    multiplier: index("mult", "multiplier"),
  };
}

type Columns = NonNullable<ReturnType<typeof columns>>;

// Only accept complete US-format decimals. parseFloat would silently truncate
// foreign formats, notes, malformed amounts and formula strings.
function positive(raw: string, dollars = true): number | null {
  const amount = dollars ? raw.replace(/^(?:USD\s*|\$)\s*/i, "") : raw;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$|^\.\d+$/.test(amount))
    return null;
  const value = Number(amount.replace(/,/g, ""));
  return value > 0 && value <= 1e12 ? value : null;
}

function missing(raw: string) {
  return !raw || /^(?:-+|n\/?a|—)$/i.test(raw);
}

type Candidate = Omit<Position, "id"> | "cash" | null;

function position(
  symbol: string,
  amount: string,
  percent: string,
  qty = "",
  price = "",
): Candidate {
  if (
    cashSymbols.has(symbol.toUpperCase().replace(/\*+$/, "")) ||
    /\*\*$/.test(symbol)
  )
    return "cash";
  // No descriptions, account identifiers, names, filenames or raw lines are ever
  // copied into the result. Only accept US-style symbols in the symbol slot.
  if (
    privateHeaders.has(normalize(symbol)) ||
    !/^[A-Z]{1,6}(?:[.-][A-Z])?$/.test(symbol) ||
    /^(TOTAL|NA|NAN|NULL)$/.test(symbol)
  )
    return null;
  let marketValue = positive(amount);
  if (missing(amount)) {
    const units = positive(qty, false);
    const unitPrice = positive(price);
    if (units && unitPrice) marketValue = units * unitPrice;
  }
  if (!marketValue || marketValue > 1e12 || /^[-(]/.test(qty)) return null;
  let expenseRatio: number | null = null;
  if (!missing(percent)) {
    // A bare third column like 000 could be the tail of an unquoted $45,000.
    if (!/^(?:\d{1,2}(?:\.\d{1,8})?|\.\d{1,8})\s*%?$/.test(percent))
      return null;
    expenseRatio = Number(percent.replace("%", "")) / 100;
  }
  return { ticker: symbol, marketValue, expenseRatio };
}

function fromTable(row: string[], c: Columns): Candidate {
  const read = (i: number) => row[i] ?? "";
  if (row.slice(c.width).some(Boolean) || row.length < c.width - 1) return null;
  if (
    c.currency >= 0 &&
    !/^(?:USD|US\$|US DOLLAR[S]?)$/i.test(read(c.currency))
  )
    return null;
  if (c.multiplier >= 0 && Number(read(c.multiplier)) !== 1) return null;
  if (
    /\b(?:cash sweep|money market|money mkt|held in cash|cash & cash investments)\b/i.test(
      read(c.description),
    ) ||
    /^(cash|money market|cash equivalents?)$/i.test(read(c.kind))
  )
    return "cash";
  if (/\b(?:options?|futures?|forex|crypto(?:currency)?)\b/i.test(read(c.kind)))
    return null;
  return position(
    read(c.symbol),
    read(c.value),
    read(c.fee),
    read(c.quantity),
    read(c.price),
  );
}

function quickPaste(row: string[], delimiter: string): Candidate {
  // A comma in a whitespace-separated amount (VOO $45,000) is a group separator.
  if (row.length === 1 || /^\S+\s/.test(row[0] ?? "")) {
    const parts = row.join(delimiter).split(/\s+/);
    if (parts.length === 2 || parts.length === 3)
      return position(parts[0]!, parts[1]!, parts[2] ?? "");
    return null;
  }
  if (row.length === 2 || row.length === 3)
    return position(row[0]!, row[1]!, row[2] ?? "");
  return null;
}

/** Pure string-in, allowlisted fields-out. Call only from the dedicated worker in the app. */
export function parsePositions(text: string): ParseResult {
  if (
    text.length > MAX_BYTES ||
    new TextEncoder().encode(text).length > MAX_BYTES
  )
    throw new InputError(LIMIT);
  if (/[\0\uFFFD]/.test(text)) throw new InputError(MALFORMED);
  const input = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  // Bound Papa's row/cell allocations even for very dense hostile input.
  if ((input.match(/[\n,\t]/g)?.length ?? 0) > 100_000)
    throw new InputError(LIMIT);
  const delimiter = input.includes("\t") ? "\t" : ",";
  const parsed: Papa.ParseResult<string[]> = new Papa.Parser({
    delimiter,
    newline: "\n",
  }).parse(input, 0, false);
  if (parsed.errors.length) throw new InputError(MALFORMED);
  const rows = parsed.data
    .map((row) => row.map((cell) => cell.trim()))
    .filter((row) => row.some(Boolean));
  const layouts = rows.map(columns);
  const table = layouts.some((layout) => layout !== undefined);
  if (!table && rows.some((row) => row.some((field) => {
    const key = normalize(field);
    return privateHeaders.has(key) || tradeHeaders.has(key);
  }))) throw new InputError(UNSUPPORTED);
  const result: ParseResult = { holdings: [], skipped: 0, cash: 0 };
  let layout: Columns | null = null;
  for (const [i, row] of rows.entries()) {
    const next = layouts[i];
    if (next !== undefined) {
      layout = next;
      continue;
    }
    if (table && !layout) continue;
    if (layout?.ib) {
      if (row[0] !== "Open Positions" || row[1] !== "Data") continue;
      if (layout.discriminator >= 0 && row[layout.discriminator] !== "Summary")
        continue;
    }
    const candidate = layout
      ? fromTable(row, layout)
      : quickPaste(row, delimiter);
    if (candidate === "cash") result.cash++;
    else if (!candidate) result.skipped++;
    else {
      if (result.holdings.length >= MAX_POSITIONS) throw new InputError(LIMIT);
      result.holdings.push({
        id: "position-" + (result.holdings.length + 1),
        ...candidate,
      });
    }
  }
  if (!result.holdings.length) throw new InputError(UNSUPPORTED);
  return result;
}

/** No exception detail from the browser, CSV library or file system crosses this boundary. */
export async function importPositions(
  request: ParseRequest,
): Promise<ParseReply> {
  try {
    let text: string;
    if ("file" in request) {
      const file = request.file;
      if (!(file instanceof File) || !/\.csv$/i.test(file.name))
        throw new InputError(UNSUPPORTED);
      if (file.size > MAX_BYTES) throw new InputError(LIMIT);
      text = await file.text();
    } else {
      text = request.text;
    }
    return { ok: true, ...parsePositions(text) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof InputError ? error.message : MALFORMED,
    };
  }
}
