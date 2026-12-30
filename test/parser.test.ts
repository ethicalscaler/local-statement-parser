import assert from "node:assert/strict";
import { test } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { importPositions, parsePositions, type ParseRequest, type ParseReply } from "../src/lib/parser/index";

test("Vanguard positions with BOM, quoted fields and a following transaction section", () => {
  const data = [
    "\uFEFFBrokerage Account 9123456",
    "",
    "Account Number,Investment Name,Symbol,Shares,Share Price,Total Value",
    '9123456,"Fund, Class A",VOO,100.25,$400.00,"$40,100.00"',
    "9123456,Vanguard Treasury,VMFXX,200,1.00,200",
    "",
    "Account Number,Trade Date,Symbol,Shares,Share Price,Amount",
    "9123456,2025-01-01,VOO,10,400,4000",
  ].join("\r\n");
  assert.deepEqual(parsePositions(data), {
    holdings: [
      {
        id: "position-1",
        ticker: "VOO",
        marketValue: 40100,
        expenseRatio: null,
      },
    ],
    cash: 1,
    skipped: 0,
  });
});

test("Fidelity sweep and account details stay out of the allowlisted result", async () => {
  const data = [
    "Account Number,Account Name,Symbol,Description,Quantity,Last Price,Current Value,Expense Ratio (%),",
    'X12345678,"Doe, Jane",FXAIX,"SSN 123-45-6789",100,$100,"$10,000",0.015%,',
    "X12345678,Jane Doe,SPAXX**,HELD IN MONEY MARKET,,,$550,,",
    'X12345678,Jane Doe,QQQ,"jane@example.org, 123 Main St",50,$500,"$25,000",--,',
    "X12345678,Jane Doe,123-45-6789,SSN,1,$4,$4,1%,",
    "X12345678,Jane Doe,X12345678,Account number,1,$4,$4,1%,",
    "X12345678,Jane Doe,Jane,Name,1,$4,$4,1%,",
    "X12345678,Jane Doe,jane@example.org,Email,1,$4,$4,1%,",
    "X12345678,Jane Doe,123 Main St,Address,1,$4,$4,1%,",
    'X12345678,Jane Doe,"=HYPERLINK(""example.org"")",Formula,1,$4,$4,1%,',
  ].join("\n");
  const result = await importPositions({
    file: new File([data], "Jane Doe 123-45-6789.CSV"),
  });
  assert.deepEqual(result, {
    ok: true,
    holdings: [
      {
        id: "position-1",
        ticker: "FXAIX",
        marketValue: 10000,
        expenseRatio: 0.00015,
      },
      {
        id: "position-2",
        ticker: "QQQ",
        marketValue: 25000,
        expenseRatio: null,
      },
    ],
    cash: 1,
    skipped: 6,
  });
});

test("Schwab Mkt Val and Qty with descriptions and totals", () => {
  const data = [
    '"Positions for John Smith ...789 as of 01/01/2026"',
    '"Symbol","Description","Qty (Quantity)","Price","Mkt Val (Market Value)","Security Type"',
    '"VTI","VANGUARD","2.5","$200.00","$510.00","ETFs"',
    '"Cash & Cash Investments","--","--","--","$100","Cash"',
    '"Account Total","","","","$610",""',
  ].join("\n");
  const { holdings, cash, skipped } = parsePositions(data);
  assert.equal(holdings[0]?.marketValue, 510);
  assert.equal(cash, 1);
  assert.equal(skipped, 1);
});

test("Interactive Brokers limits a multi-section statement to USD open-position summaries", () => {
  const data = [
    "Statement,Header,Field Name,Field Value",
    "Statement,Data,Account,John Doe",
    "Open Positions,Header,DataDiscriminator,Asset Category,Currency,Symbol,Quantity,Mult,Cost Price,Cost Basis,Close Price,Value,Unrealized P/L,Code",
    "Open Positions,Data,Summary,Stocks,USD,VOO,2,1,100,200,120,240,40,",
    "Open Positions,Data,Lot,Stocks,USD,VOO,2,1,100,200,120,240,40,",
    "Open Positions,Data,Summary,Stocks,EUR,VTI,4,1,100,400,150,600,200,",
    "Open Positions,Data,Summary,Equity Options,USD,QQQ,4,100,100,400,150,600,200,",
    "Open Positions,Total,,Stocks,USD,,,,,1000,,1600,600,",
    "Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Quantity,Price",
    "Trades,Data,Order,Stocks,USD,VOO,500,400",
  ].join("\n");
  const { holdings, skipped } = parsePositions(data);
  assert.deepEqual(holdings, [
    { id: "position-1", ticker: "VOO", marketValue: 240, expenseRatio: null },
  ]);
  assert.equal(skipped, 2);
});

test("Robinhood-style positions read fractional shares, not cash flows in transaction reports", () => {
  const { holdings } = parsePositions(
    "Instrument,Quantity,Price,Expense Ratio\nARKK,2.5,$45,0.75%\nSPY,.25,400,0",
  );
  assert.deepEqual(holdings, [
    {
      id: "position-1",
      ticker: "ARKK",
      marketValue: 112.5,
      expenseRatio: 0.0075,
    },
    { id: "position-2", ticker: "SPY", marketValue: 100, expenseRatio: 0 },
  ]);
  assert.throws(
    () =>
      parsePositions(
        "Activity Date,Instrument,Trans Code,Quantity,Price,Amount\n10/10/25,VOO,Buy,1,400,400",
      ),
    /snapshot/,
  );
});

test("quick paste accepts USD amounts, percentage points, missing fees and class shares", () => {
  const data =
    "VOO 45000\nQQQ $25,000\nARKK 15000 0.75%\nBRK.B,5000,0\nPLANAA,1500,.5";
  const { holdings } = parsePositions(data);
  assert.deepEqual(
    holdings.map((p) => [p.ticker, p.marketValue, p.expenseRatio]),
    [
      ["VOO", 45000, null],
      ["QQQ", 25000, null],
      ["ARKK", 15000, 0.0075],
      ["BRK.B", 5000, 0],
      ["PLANAA", 1500, 0.005],
    ],
  );
  assert.equal(
    parsePositions("Ticker\tAmount ($)\tExpense Ratio (%)\nVOO\t$5,100\t0.03")
      .holdings[0]?.expenseRatio,
    0.0003,
  );
  assert.equal(
    parsePositions('QQQ,"$25,000",0.25%').holdings[0]?.marketValue,
    25000,
  );
});

test("invalid, non-USD, negative and ambiguous values do not become holdings", () => {
  const rows = [
    "Ticker,Amount,Expense Ratio,Currency",
    "VOO,$200,0.03,USD",
    "SPY,-$120,0.20,USD",
    "SPY,100,0.20,CAD",
    "SPY,€100,0.20,USD",
    "SPY,1e9,0.20,USD",
    "SPY,0,0.20,USD",
    "SPY,$12.34abc,0.20,USD",
    "SPY,$12.34,-0.5%,USD",
    "SPY,$12.34,100%,USD",
    "SPY,$12,345,0.03%,USD",
  ];
  const { holdings, skipped } = parsePositions(rows.join("\n"));
  assert.equal(holdings.length, 1);
  assert.equal(skipped, 9);
  assert.throws(() => parsePositions("VOO,$45,000"), /snapshot/);
  assert.throws(
    () => parsePositions("VOO,Market Value\nSSN,123-45-6789"),
    /snapshot/,
  );
  assert.throws(
    () => parsePositions("Ticker,Value (EUR)\nVOO,123"),
    /snapshot/,
  );
});

test("malformed, oversized, malformed UTF-8, and unsupported input never echoes private text", async () => {
  for (const request of [
    { file: new File(["VOO 25"], "PRIVATE.PDF") },
    { file: new File([new Uint8Array([0xff])], "PRIVATE.csv") },
    { text: 'VOO,"PRIVATE' },
    { text: "PRIVATE 123-45-6789" },
    { text: "PRIVATE".repeat(300_000) },
    { text: "PRIVATE" + ",".repeat(100_001) },
    { text: "VOO 100\n".repeat(101) },
    { text: "" },
  ]) {
    const result = await importPositions(request);
    assert.equal(result.ok, false);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|123-45-6789/);
  }
});

test("tables of names and account numbers cannot masquerade as headerless quick paste", async () => {
  for (const text of [
    "Name,Account Number\nJANE,12345678",
    "FIRST NAME,SSN\nJOHN,123456789",
    "SSN 123456789",
    "Symbol,Quantity,Price,Market Value (EUR)\nVOO,3,250,750",
  ]) {
    const result = await importPositions({ text });
    assert.equal(result.ok, false);
    assert.doesNotMatch(JSON.stringify(result), /JANE|JOHN|12345678/);
  }
});

test("production worker parses with only a message channel and no network globals", async () => {
  const code = await readFile(new URL("../public/statement-parser.worker.js", import.meta.url), "utf8");
  assert.doesNotMatch(code, /XMLHttpRequest|\bfetch\b|WebSocket|importScripts/);
  assert.match(code, /Copyright \(c\) 2015 Matthew Holt/);
  const replies: (ParseReply | { ready: true })[] = [];
  const self = {
    postMessage: (value: ParseReply | { ready: true }) => replies.push(structuredClone(value)),
    onmessage: null as null | ((message: { data: ParseRequest }) => Promise<void>),
  };
  runInNewContext(code, { self, TextEncoder, File });
  assert.ok(self.onmessage);
  assert.deepEqual(replies.shift(), { ready: true });
  await self.onmessage({ data: { text: "VOO 45000" } });
  await self.onmessage({
    data: { file: new File(['Account Number,Symbol,Market Value\n987654,VOO,"$45,000"'], "PRIVATE.csv") },
  });
  assert.equal(replies.length, 2);
  assert.ok(replies[0] && "ok" in replies[0] && replies[0].ok);
  assert.deepEqual(replies[0], replies[1]);
  assert.doesNotMatch(JSON.stringify(replies), /PRIVATE|987654/);
});
