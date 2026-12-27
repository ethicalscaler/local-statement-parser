# local-statement-parser

**Status: planned. There is no code here yet.** This page says what we intend to build, so anyone can hold us to it.

A reader for investment statements that runs in your own browser. You choose a file, it reads your holdings, and the file never leaves your device.

## What it will do

- Read a statement in the browser, with no upload.
- Remove names, addresses and account numbers before passing anything on.
- Return a plain list of holdings: fund, units, value and date.
- Check that the holdings add up to the statement's own total, and say so when they don't.
- Ask you to confirm anything it is unsure about.

## What it will not do

- Send your statement, or anything in it, to us or anyone else.
- Guess a missing number.
- Tell you what to buy or sell.

## Which statements

Not decided. Candidates are US brokerage statements and Indian consolidated account statements from CAMS and KFintech. [Open an issue](https://github.com/ethicalscaler/local-statement-parser/issues) to tell us which one you need.

**Never attach a real statement to an issue.** Issues are public.

## Related

[fiduciary-fee-audit](https://github.com/ethicalscaler/fiduciary-fee-audit) has the fee math, and it works today.

## License

MIT. © 2026 Ethical Scaler Private Limited.

This project is software, not investment, tax or legal advice.
