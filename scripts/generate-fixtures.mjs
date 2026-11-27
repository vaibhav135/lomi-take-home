// Generates fixtures/extra/: harder, fictional test documents (multi-page, revisions that shift text,
// written-out dates and numbers, ambiguity, gaps, distractors, no text layer, not-a-PDF).
// Deterministic: fixed metadata dates, so regenerating produces identical bytes.
// Usage (repo root): node scripts/generate-fixtures.mjs
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

const OUT = fileURLToPath(new URL("../fixtures/extra/", import.meta.url));
const FIXED_DATE = new Date("2025-01-01T00:00:00Z");
const PAGE = { width: 612, height: 792, margin: 60 };
const SIZE = 10;
const LEAD = 15;

/**
 * Lay out blocks top to bottom, wrapping paragraphs and breaking pages.
 * Block: string (paragraph) | { text, bold?, size?, gapBefore? } | { rows: string[][], widths: number[] } | { space }
 */
async function renderPdf(blocks, { footer } = {}) {
	const pdf = await PDFDocument.create();
	for (const set of [pdf.setCreationDate, pdf.setModificationDate])
		set.call(pdf, FIXED_DATE);
	pdf.setProducer("lomi fixture generator");
	pdf.setCreator("lomi fixture generator");
	const regular = await pdf.embedFont(StandardFonts.Helvetica);
	const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
	const maxWidth = PAGE.width - 2 * PAGE.margin;

	let page;
	let y;
	const newPage = () => {
		page = pdf.addPage([PAGE.width, PAGE.height]);
		y = PAGE.height - PAGE.margin;
		if (footer) {
			page.drawText(footer, {
				x: PAGE.margin,
				y: PAGE.margin / 2,
				size: 8,
				font: regular,
				color: rgb(0.35, 0.35, 0.35),
			});
		}
	};
	const ensure = (h) => {
		if (y - h < PAGE.margin) newPage();
	};
	const line = (text, font, size, x = PAGE.margin) => {
		ensure(LEAD);
		page.drawText(text, { x, y, size, font });
		y -= size > SIZE ? LEAD + 4 : LEAD;
	};
	const wrap = (text, font, size) => {
		const words = text.split(" ");
		const lines = [];
		let current = "";
		for (const w of words) {
			const next = current ? `${current} ${w}` : w;
			if (font.widthOfTextAtSize(next, size) > maxWidth && current) {
				lines.push(current);
				current = w;
			} else current = next;
		}
		if (current) lines.push(current);
		return lines;
	};

	newPage();
	for (const block of blocks) {
		if (typeof block === "string") {
			for (const l of wrap(block, regular, SIZE)) line(l, regular, SIZE);
			y -= 4;
		} else if ("space" in block) {
			y -= block.space;
		} else if ("pageBreak" in block) {
			newPage();
		} else if ("rows" in block) {
			for (const row of block.rows) {
				ensure(LEAD);
				let x = PAGE.margin;
				row.forEach((cell, i) => {
					page.drawText(cell, {
						x,
						y,
						size: SIZE,
						font: block.boldFirst && row === block.rows[0] ? bold : regular,
					});
					x += block.widths[i];
				});
				y -= LEAD;
			}
			y -= 4;
		} else {
			if (block.gapBefore) y -= block.gapBefore;
			const font = block.bold ? bold : regular;
			const size = block.size ?? SIZE;
			for (const l of wrap(block.text, font, size)) line(l, font, size);
		}
	}
	return pdf.save({ useObjectStreams: false });
}

/** A PDF with only vector shapes and no text: what a scanned page looks like to a text parser. */
async function renderNoText() {
	const pdf = await PDFDocument.create();
	for (const set of [pdf.setCreationDate, pdf.setModificationDate])
		set.call(pdf, FIXED_DATE);
	pdf.setProducer("lomi fixture generator");
	const page = pdf.addPage([PAGE.width, PAGE.height]);
	for (let i = 0; i < 28; i++) {
		page.drawRectangle({
			x: 60,
			y: 700 - i * 22,
			width: 200 + ((i * 37) % 290),
			height: 8,
			color: rgb(0.2, 0.2, 0.2),
		});
	}
	return pdf.save({ useObjectStreams: false });
}

// ---------- helpers ----------
const usd = (n) =>
	`$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const money = (n) => n.toFixed(2);
const round2 = (n) => Math.round(n * 100) / 100;

// ---------- 1 & 2: two-page invoice and its reissue ----------
const halvorsenItems = [
	["Steel shelving unit, 72in, HS-7210", 6, 189.0],
	["Pallet rack beam, 96in, PR-96B", 24, 42.5],
	["Pallet rack upright frame, 12ft", 8, 218.0],
	["Wire deck, 42x46in", 24, 31.75],
	["Safety bar, 42in", 16, 14.2],
	["Hand truck, convertible, HT-300", 4, 164.0],
	["Pallet jack, 5500lb, PJ-55", 2, 489.0],
	["Anti-fatigue mat, 3x5ft", 10, 58.9],
	["Label holder strips, 48in (pack of 25)", 3, 36.0],
	["Bin, stackable, 18in, blue", 60, 7.85],
	["Bin, stackable, 12in, blue", 80, 5.4],
	["Floor marking tape, yellow, 2in x 108ft", 12, 19.5],
	["Dock bumper, molded rubber", 6, 74.0],
	["Strip door kit, 8x10ft", 1, 612.0],
	["LED high-bay fixture, 150W", 10, 129.0],
	["Fire extinguisher, ABC 10lb", 6, 61.0],
	["Extinguisher cabinet, surface mount", 6, 88.0],
	["First aid station, 100 person", 1, 214.0],
	["Eyewash station, wall mount", 2, 167.5],
	["Workbench, 72in, laminate top", 3, 398.0],
	["Stool, industrial, adjustable", 6, 72.0],
	["Pegboard panel, 48x96in", 4, 46.0],
	["Tool hook assortment (100 pcs)", 2, 29.0],
	["Delivery, liftgate and inside placement", 1, 385.0],
	["Installation, racking (labor hours)", 14, 68.0],
];
const TAX_RATE = 0.0825;
function halvorsenInvoice({ reissued }) {
	const items = reissued
		? [...halvorsenItems, ["Credit: returned bins, RMA 4471", -1, 412.8]]
		: halvorsenItems;
	const subtotal = round2(items.reduce((s, [, q, p]) => s + q * p, 0));
	const tax = round2(subtotal * TAX_RATE);
	const total = round2(subtotal + tax);
	const blocks = [
		...(reissued
			? [
					{
						text: "NOTICE OF REISSUE: This invoice was reissued on 2025-11-10 to apply a credit for returned items. All other terms, including the due date, are unchanged.",
						bold: true,
					},
					{ space: 8 },
				]
			: []),
		{ text: "HALVORSEN INDUSTRIAL SUPPLY CO.", bold: true, size: 14 },
		"2200 Foundry Road, Building C, Millbrook, OH 43071",
		{ text: "INVOICE", bold: true, size: 14, gapBefore: 10 },
		{
			rows: [
				["Invoice Number:", "HIS-2025-11-0392"],
				["Issue Date:", "2025-11-03"],
				["Due Date:", "2025-12-18"],
				["Payment Terms:", "Net 45"],
				["PO Reference:", "PO-77810"],
			],
			widths: [110, 300],
		},
		{ text: "Bill To:", bold: true, gapBefore: 6 },
		"Tessaract Fulfilment Partners, 18 Wharf Street, Port Calder, OH 43402",
		{ space: 8 },
		{
			rows: [
				["Description", "Qty", "Unit Price", "Amount"],
				...items.map(([d, q, p]) => [d, String(q), usd(p), usd(round2(q * p))]),
			],
			widths: [270, 50, 85, 85],
			boldFirst: true,
		},
		{ space: 6 },
		{
			rows: [
				["Subtotal:", usd(subtotal)],
				[`Sales Tax (${(TAX_RATE * 100).toFixed(2)}%):`, usd(tax)],
				["Total Due:", usd(total)],
			],
			widths: [140, 120],
		},
		{ space: 8 },
		"Please reference the invoice number on all payments. Remit by ACH to the account on file. Questions about this invoice: billing@halvorsen-supply.example.",
	];
	return { blocks, total };
}

// ---------- 6 & 7: three-page lease and its amendment ----------
const leaseClauses = (rentWords, rent, { amended, deposit = true }) => [
	{
		text: amended
			? "RESIDENTIAL LEASE AGREEMENT (AS AMENDED)"
			: "RESIDENTIAL LEASE AGREEMENT",
		bold: true,
		size: 14,
	},
	"Premises: 47 Juniper Terrace, Apartment 3C, Ashby Falls, VT 05101",
	...(amended
		? [
				"AMENDMENT NO. 1. The parties agree that, effective on the date of signature below, Section 3 (Rent) is replaced in full by the text that follows. Every other section of the original Agreement remains in force without change.",
			]
		: []),
	'1. PARTIES. This Residential Lease Agreement (the "Agreement") is made between Corvid Lane Properties LP ("Landlord") and Mateo Lindqvist ("Tenant"). Landlord and Tenant are each a "Party" and together the "Parties".',
	"2. TERM. The term of this Agreement is eighteen (18) months, beginning on the first day of February, 2026 and ending on the thirty-first day of July, 2027, unless ended earlier under Section 15.",
	`3. RENT. Tenant shall pay Landlord a monthly rent of ${rentWords} (${usd(rent)}), payable in advance on or before the first day of each month. Rent paid after the fifth day of the month incurs a late fee of $95.00.`,
	...(deposit
		? [
				"4. SECURITY DEPOSIT. On signing this Agreement, Tenant shall deposit with Landlord the sum of $5,750.00 as security for the performance of Tenant's obligations. The deposit will be held and returned as required by Vermont law.",
			]
		: ["4. RESERVED. This section is intentionally left blank."]),
	"5. USE OF PREMISES. The Premises shall be used only as a private residence for Tenant and the occupants listed in Schedule A. No business may be operated from the Premises without Landlord's prior written consent.",
	"6. UTILITIES. Tenant is responsible for electricity, heating oil, internet and streaming services. Landlord pays for water, sewer, trash collection and snow removal from common walkways.",
	"7. MAINTENANCE AND REPAIRS. Tenant shall keep the Premises clean and promptly report any defect, leak or damage. Landlord shall make repairs required to keep the Premises habitable within a reasonable time after notice.",
	"8. ALTERATIONS. Tenant may not paint, install fixtures, or make structural changes without Landlord's written consent. Picture hooks and removable shelving are permitted.",
	"9. PETS. One domestic cat or one dog under 40 pounds is permitted with a non-refundable pet fee of $300.00. Tenant is responsible for any damage caused by the pet.",
	"10. ENTRY. Landlord may enter the Premises with at least 48 hours' notice to inspect, repair or show the Premises, and at any time in an emergency.",
	"11. INSURANCE. Tenant shall maintain renter's insurance with liability coverage of at least $100,000 for the whole term and provide proof of coverage on request.",
	"12. SUBLETTING. Tenant may not sublet the Premises or assign this Agreement without Landlord's prior written consent, which will not be unreasonably withheld.",
	"13. NOISE AND CONDUCT. Quiet hours are from 10:00 p.m. to 7:00 a.m. Tenant shall not disturb other residents or violate building rules provided in writing.",
	"14. PARKING. One assigned parking space (No. 14) is included. Additional spaces, if available, are $45.00 per month.",
	"15. TERMINATION. Either Party may end this Agreement for material breach by giving 30 days' written notice describing the breach, if the breach is not cured within that period.",
	"16. NOTICES. Notices must be in writing and delivered by hand, by certified mail, or by email to the addresses in Schedule B.",
	"17. ENTIRE AGREEMENT. This Agreement, with its schedules, is the entire agreement of the Parties and may be changed only in a writing signed by both Parties.",
	{ text: "Signed by the Parties on the dates written below.", gapBefore: 10 },
	"Landlord: Corvid Lane Properties LP, by Imogen Achterberg, Managing Partner",
	"Tenant: Mateo Lindqvist",
];

// ---------- write everything ----------
const docs = [];
async function add(file, bytes, meta) {
	await writeFile(join(OUT, file), bytes);
	docs.push({ file, ...meta });
}

await mkdir(OUT, { recursive: true });

const inv1 = halvorsenInvoice({ reissued: false });
const inv1v2 = halvorsenInvoice({ reissued: true });
const halvorsenFields = (total) => ({
	invoice_number: "HIS-2025-11-0392",
	issue_date: "2025-11-03",
	due_date: "2025-12-18",
	vendor_name: "HALVORSEN INDUSTRIAL SUPPLY CO.",
	total_amount: money(total),
});
await add("invoice-halvorsen.pdf", await renderPdf(inv1.blocks), {
	type: "invoice",
	upload: "new document",
	tests: "Two pages, 25 line items; the total is on page 2.",
	expected: halvorsenFields(inv1.total),
});
await add("invoice-halvorsen.v2.pdf", await renderPdf(inv1v2.blocks), {
	type: "invoice",
	upload: "new version of invoice-halvorsen.pdf (after approving its values)",
	tests:
		"A notice is inserted at the top (all text shifts) and a credit line changes the total. Only total_amount should come back for review; the other four carry over.",
	expected: halvorsenFields(inv1v2.total),
	expectedPending: ["total_amount"],
});

await add(
	"invoice-written-dates.pdf",
	await renderPdf([
		{ text: "BRAMBLE & FINCH CATERING LLC", bold: true, size: 14 },
		"Studio 4, 9 Granary Lane, Wexford Hollow, ME 04011",
		{ text: "Invoice", bold: true, size: 14, gapBefore: 10 },
		"Invoice No. BF-1187",
		"Date of issue: 14 October 2025",
		"Payment due: 13 November 2025",
		{ space: 6 },
		"Event: autumn partner reception for Kestrel Ridge Advisors, 220 guests, held 11 October 2025 at the Old Customs Hall.",
		{
			rows: [
				["Item", "Amount"],
				["Plated dinner, three courses (220 guests)", "$9,240"],
				["Staffing, 14 servers and 2 captains", "$2,160"],
				["Rentals: linens, glassware, chafing dishes", "$1,000"],
			],
			widths: [330, 120],
			boldFirst: true,
		},
		"Amount due: $12,400",
		"Thank you for the opportunity to cater your event. Please pay by bank transfer within 30 days.",
	]),
	{
		type: "invoice",
		upload: "new document",
		tests:
			"Dates in words and money without cents: the model must normalise them (2025-10-14, 12400.00), and the quote stays verbatim.",
		expected: {
			invoice_number: "BF-1187",
			issue_date: "2025-10-14",
			due_date: "2025-11-13",
			vendor_name: "BRAMBLE & FINCH CATERING LLC",
			total_amount: "12400.00",
		},
	},
);

await add(
	"invoice-ambiguous.pdf",
	await renderPdf(
		[
			{ text: "Okonkwo Signal Works Ltd.", bold: true, size: 14 },
			"Unit 2, Sedgefield Trading Estate, Bramwell, NH 03301",
			{ text: "INVOICE", bold: true, size: 14, gapBefore: 10 },
			{
				rows: [
					["Invoice Number:", "OSW-55203"],
					["Issue Date:", "2025-09-29"],
					["Due Date:", "2025-10-29"],
				],
				widths: [110, 300],
			},
			{
				rows: [
					["Description", "Amount"],
					["Annual inspection, fire alarm panel and 64 detectors", "$2,400.00"],
					["Replacement smoke detectors (12)", "$780.00"],
				],
				widths: [330, 120],
				boldFirst: true,
			},
			"Subtotal: $3,180.00",
			"Total: $3,180.00",
			"Services are exempt from sales tax under the state's fire-safety exemption.",
		],
		{
			footer:
				"Okonkwo Signal Works Ltd. - Registered in New Hampshire - Thank you for your business",
		},
	),
	{
		type: "invoice",
		upload: "new document",
		tests:
			'The vendor name appears in the header and footer, and "Total: $3,180.00" is also inside "Subtotal: $3,180.00". Expect quotes flagged as ambiguous (several highlights) for the reviewer to judge.',
		expected: {
			invoice_number: "OSW-55203",
			issue_date: "2025-09-29",
			due_date: "2025-10-29",
			vendor_name: "Okonkwo Signal Works Ltd.",
			total_amount: "3180.00",
		},
		expectedAmbiguous: ["vendor_name", "total_amount"],
	},
);

await add(
	"invoice-no-due-date.pdf",
	await renderPdf([
		{ text: "PELLWORTH TYPE & PRESS", bold: true, size: 14 },
		"31 Inkwell Row, Cardigan Bay, RI 02840",
		{ text: "INVOICE", bold: true, size: 14, gapBefore: 10 },
		"Invoice Number: PTP-0098",
		"Issue Date: 2025-08-21",
		"Terms: Due on receipt",
		{
			rows: [
				["Description", "Amount"],
				["Letterpress business cards, 500, two colours", "$640.00"],
				["Envelope printing, 1000", "$310.00"],
			],
			widths: [330, 120],
			boldFirst: true,
		},
		"Total: $950.00",
	]),
	{
		type: "invoice",
		upload: "new document",
		tests:
			'No due date is stated, only "Due on receipt". due_date should be a gap with a reason, not the issue date guessed as the due date.',
		expected: {
			invoice_number: "PTP-0098",
			issue_date: "2025-08-21",
			due_date: null,
			vendor_name: "PELLWORTH TYPE & PRESS",
			total_amount: "950.00",
		},
	},
);

const leaseFields = (rent, deposit = "5750.00") => ({
	tenant_name: "Mateo Lindqvist",
	monthly_rent: rent,
	security_deposit: deposit,
	lease_start: "2026-02-01",
	term_months: "18",
});
await add(
	"lease-juniper.pdf",
	await renderPdf(
		leaseClauses("Two Thousand Eight Hundred Seventy-Five Dollars", 2875, {
			amended: false,
		}),
	),
	{
		type: "lease",
		upload: "new document",
		tests:
			'Two pages of clauses; rent written in words and digits; term as "eighteen (18) months"; start date in words.',
		expected: leaseFields("2875.00"),
	},
);
await add(
	"lease-juniper.v2.pdf",
	await renderPdf(
		leaseClauses("Two Thousand Nine Hundred Fifty Dollars", 2950, {
			amended: true,
		}),
	),
	{
		type: "lease",
		upload: "new version of lease-juniper.pdf (after approving its values)",
		tests:
			"An amendment paragraph is inserted near the top and the rent changes. Only monthly_rent should come back for review.",
		expected: leaseFields("2950.00"),
		expectedPending: ["monthly_rent"],
	},
);
await add(
	"lease-no-deposit.pdf",
	await renderPdf(
		leaseClauses("Two Thousand Eight Hundred Seventy-Five Dollars", 2875, {
			amended: false,
			deposit: false,
		}),
	),
	{
		type: "lease",
		upload: "new document",
		tests:
			"Section 4 is left blank: security_deposit should be a gap. (The $95.00 late fee and $300.00 pet fee are not a deposit.)",
		expected: leaseFields("2875.00", null),
	},
);

await add(
	"report-distractors.pdf",
	await renderPdf([
		{ text: "RIVERBEND METRO APARTMENT MARKET REVIEW", bold: true, size: 14 },
		"Prepared by Larchmont Research Group",
		"Reporting Period: Q2 2026",
		"Market Area: Old Mill District",
		{ text: "SUMMARY", bold: true, gapBefore: 8 },
		"This review focuses on the Old Mill District, where vacancy rose to 5.1% as two converted warehouse projects leased up. Average asking rent for a one-bedroom unit in the district was $1,640 per month, up 2.7% year over year. The median household income in the district was $71,300 in the latest estimate.",
		{ text: "COMPARISON WITH OTHER SUBMARKETS", bold: true, gapBefore: 8 },
		"Figures for neighbouring submarkets are included for context only.",
		{
			rows: [
				["Submarket", "Vacancy", "1BR rent", "YoY rent", "Median income"],
				["Riverbend Downtown", "6.8%", "$2,115", "1.9%", "$88,400"],
				["Cedar Flats", "4.4%", "$1,480", "3.3%", "$64,900"],
				["Old Mill District", "5.1%", "$1,640", "2.7%", "$71,300"],
				["Lakeshore North", "3.2%", "$1,905", "4.6%", "$97,250"],
			],
			widths: [150, 80, 80, 80, 100],
			boldFirst: true,
		},
		{ text: "SUPPLY PIPELINE", bold: true, gapBefore: 8 },
		"Across the metro, 1,240 units are under construction, 410 of them in Riverbend Downtown. Old Mill District has 96 units under construction in a single project expected to deliver in Q1 2027. Lakeshore North has no projects under construction.",
		{ text: "OUTLOOK", bold: true, gapBefore: 8 },
		"Larchmont expects Old Mill District vacancy to ease back toward 4.5% by mid-2027 as new supply is absorbed, with rent growth near 2.5%. Downtown vacancy is likely to stay above 6% while its pipeline delivers.",
	]),
	{
		type: "market_report",
		upload: "new document",
		tests:
			"Four submarkets each have their own vacancy, rent and income. The model must use Old Mill District (the report's market area), not a distractor. Its figures appear twice (summary and table), so quotes may be ambiguous.",
		expected: {
			report_quarter: "Q2 2026",
			market_area: "Old Mill District",
			vacancy_rate: "5.1",
			average_rent_1br: "1640.00",
			year_over_year_rent_growth: "2.7",
			median_household_income: "71300.00",
		},
	},
);

await add(
	"report-words.pdf",
	await renderPdf([
		{ text: "HARBOR POINT RENTAL SNAPSHOT", bold: true, size: 14 },
		"Prepared by Sallow Creek Analytics",
		"Reporting Period: Q4 2025",
		"Market Area: Harbor Point",
		"Harbor Point ended the year with vacancy at 3.9%, the lowest level since 2019. Average asking rent for a one-bedroom unit was $2,210 per month, and rents grew four point one percent year over year, outpacing the wider region.",
		"Household income data for Harbor Point was not available for this snapshot and will be included in the annual report.",
	]),
	{
		type: "market_report",
		upload: "new document",
		tests:
			'Rent growth written in words ("four point one percent") must become 4.1; median household income is explicitly unavailable, so it is a gap.',
		expected: {
			report_quarter: "Q4 2025",
			market_area: "Harbor Point",
			vacancy_rate: "3.9",
			average_rent_1br: "2210.00",
			year_over_year_rent_growth: "4.1",
			median_household_income: null,
		},
	},
);

await add("scanned-no-text.pdf", await renderNoText(), {
	type: "invoice",
	upload: "new document",
	tests:
		'A valid PDF with no text layer (shapes only, like a scan). Extraction fails at once, visibly: "PDF has no text layer (scanned image?)". No retries.',
	expected: null,
	expectedRun: "failed",
});

await add("not-a-pdf.pdf", "This is a plain text file with a .pdf name.\n", {
	type: "invoice",
	upload: "new document",
	tests:
		'Not a PDF despite the name: the upload is rejected with "the uploaded file is not a PDF" and nothing is stored.',
	expected: null,
	expectedUpload: 400,
});

await writeFile(
	join(OUT, "expected.json"),
	`${JSON.stringify(docs, null, 2)}\n`,
);
console.log(`wrote ${docs.length} files + expected.json to fixtures/extra/`);
