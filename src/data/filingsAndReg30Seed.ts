import type { CompanyDocument, Reg30Disclosure } from '../types/market';
import { countWords } from '../utils/filingsUtils';

function makeDoc(
  doc: Omit<CompanyDocument, 'wordCount' | 'ingestionMode' | 'visibility' | 'updatedAtIso'>,
  syncedAtIso: string
): CompanyDocument {
  return {
    ...doc,
    wordCount: countWords(doc.extractedText),
    ingestionMode: 'SEED',
    visibility: 'public_desk',
    updatedAtIso: syncedAtIso,
  };
}

/**
 * Builds 10 detailed multi-quarter corporate filings across HINDZINC, TCS, HDFCBANK,
 * RELIANCE, MARUTI, and SUNPHARMA with verbatim management remarks & multi-analyst Q&A
 * exchanges so all 4 institutional Q&A audit modes (including QoQ Tone Shift) work natively.
 */
export function buildSeedCompanyDocuments(syncedAtIso: string): CompanyDocument[] {
  return [
    makeDoc(
      {
        id: 'doc_hindzinc_q2fy27_concall',
        ticker: 'HINDZINC',
        companyName: 'Hindustan Zinc Ltd',
        docType: 'Concall Transcript',
        fiscalQuarter: 'Q2 FY27',
        filingDate: '22 Oct 2026',
        title: 'Q2 FY27 Earnings Conference Call — Verbatim Transcript & Analyst Q&A',
        sourceExchange: 'NSE',
        extractedText: `HINDUSTAN ZINC LIMITED — Q2 FY27 EARNINGS CONFERENCE CALL TRANSCRIPT
Date: 22 October 2026 | Management: Arun Misra (CEO & Whole-Time Director), Sandeep Modi (CFO)

MANAGEMENT PREPARED REMARKS:
Arun Misra (CEO): Good afternoon everyone. Q2 FY27 delivered our lowest zinc cost of production (CoP) in 16 quarters at $1,038/tonne ex-royalty, down 7% YoY, driven by 26% renewable power mix and higher domestic linkage coal availability. Refined zinc production came in at 212 kt and saleable silver hit 198 tonnes. With LME Zinc sustaining near $3,520/t and Silver above $41/oz, EBITDA margin expanded 420 bps YoY to 54.6%. We reaffirm FY27 mined metal guidance of 1,100–1,125 kt, refined metal of 1,075–1,100 kt, and saleable silver of 750–775 tonnes. Growth capex for FY27 is guided at ₹2,850 Cr (including the 160 ktpa Roaster at Debari commissioning in Q3 FY27 and 510 ktpa Fertilizer plant in Q1 FY28).

Sandeep Modi (CFO): Free cash flow before dividend stood at ₹3,940 Cr in Q2. Net cash balance was ₹6,120 Cr post the ₹8,028 Cr interim dividend outflow. Regarding renewable energy, our 530 MW RTC power delivery agreement with Serentica will take green power share to 45% by Q4 FY27, saving an incremental $35–40/t on CoP.

ANALYST Q&A SESSION:
Q1 — Amit Dixit (ICICI Securities): Congratulations on the $1,038/t CoP print. Given the Debari Roaster commissioning in Q3 and Serentica RTC ramp-up, can you quantify the FY27 exit CoP run-rate and clarify whether the ₹2,850 Cr capex includes tailings reprocessing?
Arun Misra (CEO): Yes, Amit. For FY27 full year we lower our CoP guidance band to $1,025–$1,060/tonne, with Q4 FY27 exit run-rate targeting sub-$1,010/tonne. The ₹2,850 Cr capex covers the Debari Roaster (₹920 Cr), Hindustan Zinc Alloys expansion (₹480 Cr), and Phase-1 tailings plant engineering (₹310 Cr), while Phase-2 tailings capex of ₹1,400 Cr will fall in FY28.

Q2 — Ritesh Shah (Investec Capital): Two questions for Sandeep. First, what is the hedging position on LME Zinc and Silver for H2 FY27? Second, with promoter pledge still at 38.2% and market chatter around another Vedanta OFS or demerger of zinc-silver entities, what is the Board's stance on special dividends versus retaining cash for the 2x expansion?
Sandeep Modi (CFO): On hedging, we have locked 18% of H2 FY27 zinc volumes at $3,380/t and 22% of silver volumes at $39.50/oz, leaving ~80% open to spot realizations. On promoter OFS and demerger structure, as operating management we cannot comment on shareholder-level decisions or timing of any corporate restructuring; our dividend policy continues to balance growth capex and shareholder payouts on a case-by-case Board evaluation.

Q3 — Sumangal Nevatia (Kotak Institutional Equities): Could you share the grade profile at Rampura Agucha and Sindesar Khurd mines? We noticed ore grade slipped 20 bps sequentially — is that temporary development dilution or structural?
Arun Misra (CEO): Good catch, Sumangal. Composite mined ore grade was 7.42% in Q2 vs 7.62% in Q1 purely due to planned shaft deepening at Sindesar Khurd. Grade rebounds to 7.65–7.75% in Q3 FY27 as higher-grade stopes open up, supporting our 750–775 tonne silver target.

KEY DISCLOSED RISKS & HEADWINDS:
1. LME Zinc & Silver price volatility if China smelter utilization rises above 86%.
2. Potential renewal delay in Rajasthan captive mining royalty litigation and Supreme Court mineral tax cess interpretation.
3. Parent-level promoter pledge overhang (38.2%) and potential secondary OFS supply.`,
      },
      syncedAtIso
    ),
    makeDoc(
      {
        id: 'doc_hindzinc_q1fy27_concall',
        ticker: 'HINDZINC',
        companyName: 'Hindustan Zinc Ltd',
        docType: 'Concall Transcript',
        fiscalQuarter: 'Q1 FY27',
        filingDate: '24 Jul 2026',
        title: 'Q1 FY27 Earnings Conference Call — Prior Quarter Reference Transcript',
        sourceExchange: 'NSE',
        extractedText: `HINDUSTAN ZINC LIMITED — Q1 FY27 EARNINGS CONFERENCE CALL TRANSCRIPT
Date: 24 July 2026 | Management: Arun Misra (CEO), Sandeep Modi (CFO)

MANAGEMENT PREPARED REMARKS:
Arun Misra (CEO): Q1 FY27 zinc CoP stood at $1,107/tonne ex-royalty as imported coal prices stayed elevated and renewable power penetration was still 14%. EBITDA margin was 50.4%. We guided FY27 CoP at $1,075–$1,125/tonne and flagged that domestic linkage coal allocation remained tight in May–June. Saleable silver production was 167 tonnes due to lower lead-silver concentrate throughput at Chanderiya. Growth capex guidance stood at ₹2,700–₹2,900 Cr, with Debari Roaster facing a minor 6-week civil contractor delay.

ANALYST Q&A SESSION:
Q1 — Vikash Singh (PhillipCapital): Why did CoP stay above $1,100/t in Q1 and when does renewable power materially reduce power costs?
Sandeep Modi (CFO): Imported coal inventory carried from Q4 FY26 kept power costs elevated by ~$45/t in Q1. We expect gradual relief from Q2 onwards as Serentica RE capacity ramps up, though full cost visibility depends on grid transmission approvals.

KEY DISCLOSED RISKS:
1. Imported thermal coal cost inflation and tight linkage availability.
2. Temporary 6-week civil delay at Debari 160 ktpa Roaster project.`,
      },
      syncedAtIso
    ),
    makeDoc(
      {
        id: 'doc_hindzinc_credit_rating',
        ticker: 'HINDZINC',
        companyName: 'Hindustan Zinc Ltd',
        docType: 'Credit Rating',
        fiscalQuarter: 'Q2 FY27',
        filingDate: '06 Nov 2026',
        title: 'CRISIL Ratings Surveillance Note — AAA (Watch Developing) & Liquidity Review',
        sourceExchange: 'CRISIL / ICRA',
        extractedText: `CRISIL RATINGS — HINDUSTAN ZINC LIMITED CREDIT RATIONALE (06 Nov 2026)
Rating Action: Long-Term Rating reaffirmed at 'CRISIL AAA' | Commercial Paper 'CRISIL A1+' | Outlook: Rating Watch with Developing Implications.

KEY RATING DRIVERS:
1. First-quartile global zinc cost curve (CoP $1,038/t in Q2 FY27) and >75% domestic primary zinc market share drive superior operating EBITDA margins (>52%).
2. Strong liquidity buffer of ₹6,120 Cr net cash as of 30 Sep 2026, even after heavy dividend payouts exceeding ₹14,500 Cr over the last 12 months.
3. Monitorable Risk: Continued high dividend upstreaming to parent Vedanta Ltd (63.4% stake; 38.2% encumbered) and Supreme Court ruling on retrospective state mineral taxes remain key rating watchpoints. Any debt-funded dividend taking Net Debt/EBITDA above 0.75x would trigger a negative rating action.`,
      },
      syncedAtIso
    ),
    makeDoc(
      {
        id: 'doc_tcs_q2fy27_concall',
        ticker: 'TCS',
        companyName: 'Tata Consultancy Services',
        docType: 'Concall Transcript',
        fiscalQuarter: 'Q2 FY27',
        filingDate: '14 Oct 2026',
        title: 'Q2 FY27 Earnings Conference Call — Verbatim Transcript & Analyst Q&A',
        sourceExchange: 'NSE',
        extractedText: `TATA CONSULTANCY SERVICES — Q2 FY27 EARNINGS CONFERENCE CALL TRANSCRIPT
Date: 14 October 2026 | Management: K. Krithivasan (CEO & MD), Samir Seksaria (CFO), Milind Lakkad (CHRO)

MANAGEMENT PREPARED REMARKS:
K. Krithivasan (CEO): Good evening. Q2 FY27 revenue grew 2.1% QoQ in constant currency (6.4% YoY CC) led by North America BFSI returning to positive sequential growth (+1.8% QoQ) and Manufacturing (+2.9% QoQ). Order book TCV stood strong at $9.8 billion, above our $7–9 billion comfort band, with North America TCV at $5.1 billion and BFSI TCV at $3.2 billion. Our GenAI & Agentic AI pipeline doubled over the last two quarters to $2.4 billion in active engagements across 410 clients.

Samir Seksaria (CFO): Operating EBIT margin expanded 60 bps QoQ to 25.1%, aided by 40 bps pyramid optimization, 30 bps lower sub-contractor costs (now 4.8% of revenue), and 20 bps currency tailwind with USD/INR near 92.2, partially offset by 30 bps BSNL ramp-up drag. Cash conversion remained pristine with Operating Cash Flow at 104.2% of Net Income. We reiterate our aspirational EBIT margin band of 26–28% exiting FY27, with FY27 capex guided at ₹3,600 Cr focused on sovereign AI data centers and enterprise cloud labs.

ANALYST Q&A SESSION:
Q1 — Ankur Rudra (J.P. Morgan): Krithi, BFSI in North America grew 1.8% QoQ after five sluggish quarters. Are US money-center banks finally releasing discretionary transformation budgets, or is this still cost-takeout vendor consolidation?
K. Krithivasan (CEO): Ankur, we are seeing genuine green shoots in US regional and Tier-1 banks following the Fed rate-cut trajectory. While ~65% of deals remain cloud modernization and core-banking cost optimization, short-cycle discretionary projects in payments and wealth platforms picked up meaningfully in August and September.

Q2 — Kawaljeet Saluja (Kotak Institutional Equities): Samir, BSNL revenue is set to taper off in H2 FY27. Given that BSNL contributed ~280 bps to YoY growth over the past year, will core developed-market growth be fast enough to prevent a growth air-pocket in Q4 FY27, and what exact margin uplift do you expect once BSNL hardware pass-through ends?
Samir Seksaria (CFO): On margins, BSNL tapering provides a clear 60–80 bps tailwind to gross and EBIT margins starting Q4 FY27, bringing us closer to our 26% exit goal. On the exact revenue replacement pace in Q4, client furlough intensity in December and FY28 budget sign-offs are still evolving, so we prefer not to provide a specific quarterly revenue growth number at this stage.

Q3 — Sudheer Guntupalli (Kotak MF): Can you quantify the pricing impact of GenAI on renewal deals? Are clients demanding 15–20% productivity pass-backs on application maintenance renewals?
K. Krithivasan (CEO): Clients do expect 10–15% productivity sharing on legacy ADM renewals, which we offset by expanding scope into data estate readiness and AI-ops governance. Net-net, total contract value on renewals with AI embedded has remained flat to +4% higher.

KEY DISCLOSED RISKS & HEADWINDS:
1. BSNL 4G rollout tapering creates a ~250 bps YoY optical revenue headwind in H2 FY27.
2. European automotive and retail clients remain cautious on discretionary IT spend.
3. GenAI productivity pass-backs (10–15%) on legacy application maintenance renewals.`,
      },
      syncedAtIso
    ),
    makeDoc(
      {
        id: 'doc_tcs_q1fy27_concall',
        ticker: 'TCS',
        companyName: 'Tata Consultancy Services',
        docType: 'Concall Transcript',
        fiscalQuarter: 'Q1 FY27',
        filingDate: '12 Jul 2026',
        title: 'Q1 FY27 Earnings Conference Call — Prior Quarter Reference Transcript',
        sourceExchange: 'NSE',
        extractedText: `TATA CONSULTANCY SERVICES — Q1 FY27 EARNINGS CONFERENCE CALL TRANSCRIPT
Date: 12 July 2026 | Management: K. Krithivasan (CEO & MD), Samir Seksaria (CFO)

MANAGEMENT PREPARED REMARKS:
K. Krithivasan (CEO): Q1 FY27 constant-currency growth was 1.3% QoQ, largely supported by India regional markets (BSNL ramp), while North America BFSI remained muted (-0.4% QoQ) as clients paused discretionary spend awaiting clearer macro rate signals. TCV stood at $8.3 billion, within our $7–9 billion range. Client decision cycles remained elongated across US retail and European manufacturing.

Samir Seksaria (CFO): Operating margin was 24.5%, impacted by annual wage hikes (-150 bps) and third-party equipment costs. We remain cautious on calling a broad-based recovery in discretionary tech budgets until H2 FY27.

ANALYST Q&A SESSION:
Q1 — Vibhor Singhal (Nuvama): When do you expect North America BFSI to inflect positively?
K. Krithivasan (CEO): It is still early to call a sustained turn; pipelines are healthy, but clients continue to scrutinize discretionary spend closely.

KEY DISCLOSED RISKS:
1. Elongated deal decision cycles and cautious US BFSI discretionary spending.
2. Margin pressure from wage increments and lower-margin India hardware pass-through.`,
      },
      syncedAtIso
    ),
    makeDoc(
      {
        id: 'doc_hdfcbank_q2fy27_concall',
        ticker: 'HDFCBANK',
        companyName: 'HDFC Bank Ltd',
        docType: 'Concall Transcript',
        fiscalQuarter: 'Q2 FY27',
        filingDate: '19 Oct 2026',
        title: 'Q2 FY27 Earnings Conference Call — Verbatim Transcript & Analyst Q&A',
        sourceExchange: 'NSE',
        extractedText: `HDFC BANK LIMITED — Q2 FY27 EARNINGS CONFERENCE CALL TRANSCRIPT
Date: 19 October 2026 | Management: Sashidhar Jagdishan (MD & CEO), Srinivasan Vaidyanathan (CFO)

MANAGEMENT PREPARED REMARKS:
Sashidhar Jagdishan (MD & CEO): Thank you for joining us. Q2 FY27 marks a decisive inflection in our post-merger balance-sheet glide path. Loan-to-Deposit Ratio (LDR) improved by 340 bps QoQ to 98.4% (down from peak 110% post-merger), as average deposits grew 15.6% YoY (+₹1.12 lakh Cr sequential accretion) while gross advances were calibrated at 7.4% YoY. Net Interest Margin (NIM) held resilient at 3.48% on total assets (3.67% on interest-earning assets). GNPA stayed benign at 1.34% with NNPA at 0.40% and PCR at 71.2%.

Srinivasan Vaidyanathan (CFO): We completed ₹22,500 Cr of IBPC and securitization assignments during Q2 to accelerate LDR normalization without sacrificing retail franchise pricing. Core fee income rose 14.8% YoY. Cost-to-income improved 90 bps QoQ to 40.4%. We plan to add 650–700 branches in FY27 (240 opened in H1) with branch capex budgeted at ₹1,850 Cr. Once LDR approaches the 88–90% zone in FY28, loan growth will re-accelerate at or above system credit growth.

ANALYST Q&A SESSION:
Q1 — Mahrukh Adajania (Nuvama Institutional): Sashi, deposit accretion of ₹1.12 lakh Cr in Q2 was well ahead of street expectations. How much of this came from retail term deposits versus bulk wholesale deposits, and what is the cost-of-funds trajectory?
Srinivasan Vaidyanathan (CFO): Over 82% of incremental deposits in Q2 were granular retail deposits, and CASA ratio stabilized at 35.6%. Cost of funds ticked up only 3 bps QoQ to 4.92%, and we believe term deposit repricing has now largely peaked.

Q2 — Suresh Ganapathy (Macquarie): With RBI tightening norms on unsecured personal loans and microfinance across peers, what is HDFC Bank's slippage ratio in unsecured retail and credit cards, and what exact NIM expansion can we model if RBI cuts repo by 50 bps in H2?
Sashidhar Jagdishan (MD & CEO): Our unsecured retail GNPA remains below 1.45% and credit cost printed at 46 bps, well inside our benign cycle range, because 78% of our personal loan book is salaried existing-to-bank customers. On exact NIM sensitivity to a 50 bps RBI rate cut, while EBLR loans reprice faster than term deposits, the benefit from retiring high-cost eHDFC borrowings (~₹1.4 lakh Cr maturing over 24 months) will provide a structural offset — though we do not provide a point NIM forecast for individual quarters.

Q3 — Kunal Shah (Citigroup): Any update on the HDB Financial Services IPO timeline and capital release?
Srinivasan Vaidyanathan (CFO): The Board approved the ₹12,500 Cr IPO comprising ₹2,500 Cr fresh issue and ₹10,000 Cr Offer for Sale by HDFC Bank. DRHP filing is on track for Q3 FY27, which will strengthen CET-1 ratio (currently 17.3%) by ~40–50 bps upon completion.

KEY DISCLOSED RISKS & HEADWINDS:
1. Elevated competitive intensity for granular retail CASA deposits across PSU and private banks.
2. Temporary EBLR loan repricing lag if RBI delivers front-loaded repo cuts before term deposits reprice.`,
      },
      syncedAtIso
    ),
    makeDoc(
      {
        id: 'doc_hdfcbank_q2fy27_ip',
        ticker: 'HDFCBANK',
        companyName: 'HDFC Bank Ltd',
        docType: 'Investor Presentation',
        fiscalQuarter: 'Q2 FY27',
        filingDate: '19 Oct 2026',
        title: 'Q2 FY27 Investor Presentation — Post-Merger LDR Glide Path & Deposit Granularity',
        sourceExchange: 'BSE',
        extractedText: `HDFC BANK — Q2 FY27 INVESTOR PRESENTATION SUMMARY (19 Oct 2026)
Slide 4 — Balance Sheet Transformation:
• Total Deposits: ₹25.02 Lakh Cr (+15.6% YoY, +4.7% QoQ) | Retail Deposit Share: 84.1%
• Gross Advances: ₹25.19 Lakh Cr (+7.4% YoY) | Retail + CRB Rural grew 12.1% YoY; Corporate book pruned 2.4% QoQ for margin protection.
• Credit-Deposit Ratio (LDR): Improved from 103.5% (Q1 FY27) to 98.4% (Q2 FY27). Target < 90% by FY28.
• RoA: 1.94% annualized | RoE: 16.2% | CET-1 Capital Adequacy: 17.3% | LCR: 127%.

Slide 11 — Digital & Distribution Scale:
• Branch Network: 9,092 branches across 4,088 cities/towns (+240 branches added in H1 FY27).
• PayZapp 2.0 & SmartHub Vyapar active merchant base crossed 4.8 million (+28% YoY).`,
      },
      syncedAtIso
    ),
    makeDoc(
      {
        id: 'doc_reliance_q2fy27_ip',
        ticker: 'RELIANCE',
        companyName: 'Reliance Industries Ltd',
        docType: 'Investor Presentation',
        fiscalQuarter: 'Q2 FY27',
        filingDate: '18 Oct 2026',
        title: 'Q2 FY27 Consolidated Earnings Presentation — Jio ARPU, Retail Stores & New Energy',
        sourceExchange: 'NSE',
        extractedText: `RELIANCE INDUSTRIES LIMITED — Q2 FY27 INVESTOR PRESENTATION (18 Oct 2026)
Consolidated EBITDA: ₹46,240 Cr (+9.2% YoY) | Net Debt/EBITDA: 0.64x | Consolidated Capex Q2: ₹31,400 Cr.

1. JIO PLATFORMS (DIGITAL SERVICES):
• ARPU rose 11.4% QoQ to ₹204.6 following July tariff revisions; full tariff pass-through expected over Q3–Q4 FY27 targeting ₹218–₹222 exit ARPU.
• 5G subscriber base crossed 158 million (36% of total wireless data traffic); JioAirFiber reached 3.4 million connected premises.
• Jio EBITDA margin expanded 180 bps YoY to 53.2%.

2. RELIANCE RETAIL VENTURES:
• Gross Revenue: ₹82,450 Cr (+9.8% YoY); EBITDA margin at 8.7% (+30 bps YoY).
• Opened 412 gross new stores (net +218 after format rationalization) taking total network to 19,142 stores covering 81.2 million sq.ft.
• Quick-commerce dark store network scaled to 680 hubs across top 35 cities via JioMart Express.

3. NEW ENERGY GIGA COMPLEX (JAMNAGAR):
• 10 GW Solar PV module & cell gigafactory commissioning on schedule for Q4 FY27; 30 GWh LFP battery pack line slated for H2 FY28.
• Committed New Energy capex: ₹75,000 Cr over FY26–FY28, funded entirely via internal accruals.

KEY DISCLOSED RISKS:
1. O2C refining & petchem cracks remain cyclical amidst Chinese capacity additions (O2C EBITDA margin compressed 110 bps YoY).
2. Near-term subscriber SIM consolidation following the 15–20% prepaid tariff hike.`,
      },
      syncedAtIso
    ),
    makeDoc(
      {
        id: 'doc_maruti_q2fy27_concall',
        ticker: 'MARUTI',
        companyName: 'Maruti Suzuki India Ltd',
        docType: 'Concall Transcript',
        fiscalQuarter: 'Q2 FY27',
        filingDate: '29 Oct 2026',
        title: 'Q2 FY27 Earnings Conference Call — CNG Mix, e-Vitara Launch & Margin Guidance',
        sourceExchange: 'NSE',
        extractedText: `MARUTI SUZUKI INDIA LIMITED — Q2 FY27 EARNINGS CONFERENCE CALL TRANSCRIPT
Date: 29 October 2026 | Management: Rahul Bharti (ED - Corporate Affairs), Arnab Roy (CFO)

MANAGEMENT PREPARED REMARKS:
Rahul Bharti (ED): Q2 FY27 total wholesale volumes were 5.48 lakh units (+3.4% YoY) with exports surging 18.2% YoY to 82,400 units. CNG share of domestic passenger vehicles reached a record 33.8%, while SUV portfolio (Grand Vitara, Fronx, Brezza, Jimny) drove 38.4% of revenue. Rural retail demand grew 8.6% YoY, outpacing urban (+2.1% YoY). Our first global Battery EV, the e-Vitara built at Gujarat plant, enters export production in Q4 FY27 with domestic retail launch in Q1 FY28.

Arnab Roy (CFO): EBITDA margin came in at 12.1% (-50 bps QoQ) due to higher festive sales promotion discounts averaging ₹28,400/vehicle (vs ₹21,700 in Q1) and commodity steel/aluminium inflation of ~40 bps. FY27 capex is reaffirmed at ₹10,200 Cr covering the Kharkhoda greenfield plant Phase-1 (2.5 lakh units commissioning Q4 FY27) and EV tooling.

ANALYST Q&A SESSION:
Q1 — Kapil Singh (Nomura): Arnab, discounts jumped to ₹28,400/unit in Q2. With festive retail clearing dealer inventory down to 29 days, do you expect discounts to normalize in Q3 FY27 and EBITDA margin to recover above 12.5%?
Arnab Roy (CFO): Yes, Kapil. Dealer network inventory fell from 38 days in September to 29 days post-Diwali. We expect promotional spend to moderate by ₹3,000–₹4,000/unit in Q3, aided by 140 bps operating leverage from Kharkhoda ramp-up and rising export mix (targeting 3.3 lakh export units in FY27).

Q2 — Gunjan Prithyani (Bank of America): Could you detail the margin profile of e-Vitara EV exports versus ICE SUVs and confirm whether FY28 Kharkhoda Phase-2 capacity will add another 2.5 lakh units?
Rahul Bharti (ED): Kharkhoda Phase-2 (2.5 lakh units) is board-approved for FY28, taking total capacity to 2.85 million units. On e-Vitara unit margins, battery cell localization and European export pricing are still being finalized with Suzuki Motor Corp, so we cannot disclose EV-level EBITDA margins today.

KEY DISCLOSED RISKS & HEADWINDS:
1. Elevated urban entry-level hatchback sluggishness and competitive discounting in compact SUVs.
2. Precious metal (PGM) and HRC steel/aluminium cost volatility + JPY/INR currency swings on imported kits.`,
      },
      syncedAtIso
    ),
    makeDoc(
      {
        id: 'doc_sunpharma_q2fy27_concall',
        ticker: 'SUNPHARMA',
        companyName: 'Sun Pharmaceutical Inds',
        docType: 'Concall Transcript',
        fiscalQuarter: 'Q2 FY27',
        filingDate: '30 Oct 2026',
        title: 'Q2 FY27 Earnings Conference Call — Global Specialty, Leqselvi & R&D Spend',
        sourceExchange: 'NSE',
        extractedText: `SUN PHARMACEUTICAL INDUSTRIES — Q2 FY27 EARNINGS CONFERENCE CALL TRANSCRIPT
Date: 30 October 2026 | Management: Dilip Shanghvi (Chairman & MD), C.S. Muralidharan (CFO), Abhay Gandhi (CEO - North America)

MANAGEMENT PREPARED REMARKS:
Dilip Shanghvi (MD): Q2 FY27 consolidated revenue rose 11.4% YoY to ₹13,680 Cr, with Global Specialty sales expanding 21.8% YoY to $312 million (now 19.6% of consolidated revenue), led by Ilumya ($168M, +24% YoY), Winlevi, and Cequa. India formulations grew 11.8% YoY, outperforming IPM by 310 bps with market share rising to 8.6%. EBITDA margin stood strong at 28.4% (+160 bps YoY).

C.S. Muralidharan (CFO): R&D expenditure was ₹842 Cr (6.2% of sales), and we maintain FY27 R&D guidance at 7.5–8.0% of sales as Phase-3 clinical trials for Ilumya psoriatic arthritis and MM-II accelerate in H2 FY27. Net cash stood at $2.6 billion, providing ample dry powder for specialty dermatology and ophthalmology licensing deals.

ANALYST Q&A SESSION:
Q1 — Neha Manpuria (Bank of America): Dilip-bhai, following the USFDA approval of Leqselvi (deuruxolitinib) for severe alopecia areata, what is the realistic commercial launch window once patent litigation wraps up, and what incremental SG&A spend should we bake in for FY27?
Abhay Gandhi (CEO - North America): Neha, we are fully launch-ready with specialty dermatology field reps already covering 90% of target prescribers via Ilumya and Winlevi. Incremental launch SG&A is estimated at $45–$55 million annualized, though exact launch date remains subject to the appellate court ruling on the preliminary injunction motion.

Q2 — Prakash Agarwal (Axis Capital): On Halol and Mohali USFDA facilities, when do you anticipate re-inspection and resolution of the Import Alert at Halol?
Dilip Shanghvi (MD): Remediation milestones at Halol and Dadra are complete and we have submitted our readiness dossier to USFDA; however, inspection scheduling rests entirely with the agency, so we prefer not to hazard a specific quarter for clearance.

Q3 — Damayanti Kerai (HSBC): India specialty & chronic therapies delivered 11.8% YoY growth. Can Sun sustain double-digit India growth in FY27–FY28 with 400 new field reps added?
Dilip Shanghvi (MD): Yes, we target high-single to low-double-digit growth (10–12% YoY) in India formulations, anchored by cardiology, CNS, and dermatology new launches (16 new products launched in Q2).

KEY DISCLOSED RISKS & HEADWINDS:
1. US appellate litigation overhang delaying commercial launch of Leqselvi in severe alopecia areata.
2. Pending USFDA re-inspection and Import Alert clearance at Halol facility.
3. Step-up in clinical R&D intensity (7.5–8.0% of sales) and specialty launch SG&A in H2 FY27.`,
      },
      syncedAtIso
    ),
  ];
}

/**
 * Builds 28 realistic disclosures across all 7 institutional SEBI Reg. 30 & Insider streams:
 * - 10 Operational Disclosures (3 Monthly Auto Sales, 2 Retail Store Additions,
 *   2 Pre-Quarter Business Updates, 2 Order Wins & Capex, 1 USFDA Approval)
 * - 6 M&A & Restructuring Disclosures (SEBI LODR Reg. 30 Annexure-A)
 * - 12 KMP & Promoter Insider Trades (SEBI PIT Reg. 7(2) Form C), including
 *   2+ KMP open-market buy clusters within 30 days (HDFCBANK & SUNPHARMA) and routine ESOPs.
 */
export function buildSeedReg30Disclosures(): Reg30Disclosure[] {
  return [
    // =========================================================================
    // STREAM 1: MONTHLY AUTO SALES (3)
    // =========================================================================
    {
      id: 'reg30_auto_maruti',
      timestampIst: '01 Nov, 09:42 IST',
      dateIso: '2026-11-01',
      exchange: 'NSE',
      ticker: 'MARUTI',
      companyName: 'Maruti Suzuki India Ltd',
      category: 'Monthly Auto Sales',
      headline: 'October total wholesales hit all-time monthly record of 2,06,434 units (+4.2% YoY, +11.8% MoM)',
      keyMetricLabel: 'Total Wholesales',
      keyMetricValue: '2,06,434 units (+4.2% YoY)',
      secondaryMetrics: [
        { label: 'MoM Growth', value: '+11.8%' },
        { label: 'Exports', value: '33,168 (+24.6% YoY)' },
        { label: 'CNG + UV Mix', value: '58.2% of PV' },
      ],
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'Maruti Suzuki reported highest-ever monthly dispatches of 2,06,434 units in October (Domestic PV: 1,59,591; LCV: 3,539; Sales to OEM: 10,136; Exports: 33,168). Festive retail deliveries exceeded 2,18,000 units, cutting dealer inventory to 29 days.',
      earningsReadThrough:
        'Superior export (+24.6% YoY) and UV/CNG mix lifts Q3 FY27 ASP by ~₹18,000/unit and supports ~50 bps QoQ EBITDA margin recovery toward 12.6%.',
      filingRef: 'NSE/REG30/MARUTI/2026-11-01',
      parserSource: 'SEED',
    },
    {
      id: 'reg30_auto_mm',
      timestampIst: '01 Nov, 10:15 IST',
      dateIso: '2026-11-01',
      exchange: 'NSE',
      ticker: 'M&M',
      companyName: 'Mahindra & Mahindra Ltd',
      category: 'Monthly Auto Sales',
      headline: 'October SUV wholesales surge +25.4% YoY to 54,504 units; Farm Tractors jump +30.1% YoY',
      keyMetricLabel: 'SUV & Tractor Vol',
      keyMetricValue: '54,504 SUVs (+25.4% YoY)',
      secondaryMetrics: [
        { label: 'Tractors', value: '65,453 (+30.1% YoY)' },
        { label: 'MoM Auto', value: '+6.8%' },
        { label: 'EV/Born Electric', value: 'XEV 9e Ramp Q4' },
      ],
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'M&M posted record monthly SUV wholesales of 54,504 units led by Thar Roxx, XUV 3XO, and Scorpio-N order backlog, alongside festive tractor wholesales of 65,453 units (+30.1% YoY) fueled by reservoir levels at 114% of LPA.',
      earningsReadThrough:
        'High-margin Farm Equipment Segment (18%+ EBIT margin) outperformance drives 4–5% consensus FY27 EPS upgrade visibility.',
      filingRef: 'NSE/REG30/MM/2026-11-01',
      parserSource: 'SEED',
    },
    {
      id: 'reg30_auto_tatamotors',
      timestampIst: '01 Nov, 11:04 IST',
      dateIso: '2026-11-01',
      exchange: 'BSE',
      ticker: 'TATAMOTORS',
      companyName: 'Tata Motors Ltd',
      category: 'Monthly Auto Sales',
      headline: 'Domestic PV wholesales flat at 48,131 units (-0.4% YoY) while EV dispatches slip -2.1% YoY; MHCV soft',
      keyMetricLabel: 'Domestic PV + CV',
      keyMetricValue: '80,839 units (-0.1% YoY)',
      secondaryMetrics: [
        { label: 'EV Mix', value: '11.1% (5,355 units)' },
        { label: 'CV Domestic', value: '32,708 (+0.3% YoY)' },
        { label: 'MoM Change', value: '+16.2%' },
      ],
      impact: 'MISS / CAUTIOUS',
      filingSummary:
        'Tata Motors domestic wholesales came in slightly below street estimates of 84,500 units as fleet EV demand cooled post subsidy expiry and MHCV tipper demand trailed post-monsoon infrastructure execution.',
      earningsReadThrough:
        'Combined with JLR China retail softness, muted domestic EV volume keeps near-term PV EBITDA margin rangebound near 6.4% until Curvv EV & Sierra EV scale.',
      filingRef: 'BSE/REG30/TATAMOTORS/2026-11-01',
      parserSource: 'SEED',
    },

    // =========================================================================
    // STREAM 2: STORE ADDITIONS & RETAIL (2)
    // =========================================================================
    {
      id: 'reg30_retail_trent',
      timestampIst: '14 Nov, 16:48 IST',
      dateIso: '2026-11-14',
      exchange: 'NSE',
      ticker: 'TRENT',
      companyName: 'Trent Ltd',
      category: 'Store Additions & Retail',
      headline: 'Added 42 net Zudio & 7 Westside stores in Q2/Oct; total fashion footprint crosses 892 stores & 11.4M sq.ft',
      keyMetricLabel: 'Net Stores / SSSG',
      keyMetricValue: '+49 Net Stores · +12.4% SSSG',
      secondaryMetrics: [
        { label: 'Total Network', value: '892 Stores (618 Zudio)' },
        { label: 'Retail Area Added', value: '+0.62M sq.ft' },
        { label: 'Star Bazaar', value: '76 Stores (+26% YoY)' },
      ],
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'Trent reported aggressive Zudio expansion across Tier-2/3 cities with 48 gross openings (6 consolidations), adding 0.62 million sq.ft of retail space while sustaining double-digit like-for-like (SSSG) fashion growth of +12.4%.',
      earningsReadThrough:
        'Industry-leading sales density (>₹18,500/sq.ft) and disciplined Zudio franchisee capex sustain >30% revenue CAGR and operating leverage.',
      filingRef: 'NSE/REG30/TRENT/2026-11-14',
      parserSource: 'SEED',
    },
    {
      id: 'reg30_retail_titan',
      timestampIst: '06 Nov, 17:20 IST',
      dateIso: '2026-11-06',
      exchange: 'BSE',
      ticker: 'TITAN',
      companyName: 'Titan Company Ltd',
      category: 'Store Additions & Retail',
      headline: 'Added 75 net retail stores across Tanishq, Mia & CaratLane; Jewellery domestic growth surges +25% YoY',
      keyMetricLabel: 'Network Expansion',
      keyMetricValue: '+75 Net Stores (3,248 Total)',
      secondaryMetrics: [
        { label: 'Jewellery YoY', value: '+25.0% YoY' },
        { label: 'Retail Area', value: '+0.24M sq.ft' },
        { label: 'CaratLane', value: '+16 Stores (+28% YoY)' },
      ],
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'Titan expanded its combined retail footprint to 3,248 stores (+75 net additions: 24 Tanishq/Mia, 16 CaratLane, 22 Watches & Wearables, 13 EyeCare), capitalizing on post-customs-duty-cut gold jewellery demand and wedding buying.',
      earningsReadThrough:
        'Strong buyer growth (+14% YoY) offsets elevated gold spot prices; watch studded ratio (currently 30%) for 30–40 bps EBIT margin expansion.',
      filingRef: 'BSE/REG30/TITAN/2026-11-06',
      parserSource: 'SEED',
    },

    // =========================================================================
    // STREAM 3: PRE-QUARTER BUSINESS UPDATES (2)
    // =========================================================================
    {
      id: 'reg30_preq_hdfcbank',
      timestampIst: '04 Nov, 08:55 IST',
      dateIso: '2026-11-04',
      exchange: 'NSE',
      ticker: 'HDFCBANK',
      companyName: 'HDFC Bank Ltd',
      category: 'Pre-Quarter Business Updates',
      headline: 'Provisional Business Update: Average Deposits jump +15.8% YoY; LDR improves further to 97.6%',
      keyMetricLabel: 'Deposits / Advances',
      keyMetricValue: 'Deposits +15.8% · Loans +7.6% YoY',
      secondaryMetrics: [
        { label: 'CASA Ratio', value: '35.8% (+20 bps QoQ)' },
        { label: 'Avg Deposits', value: '₹25.38 Lakh Cr' },
        { label: 'LDR Glide Path', value: '97.6% (-80 bps MoM)' },
      ],
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'HDFC Bank released its provisional mid-quarter operational update showing average deposits rose 15.8% YoY (+₹36,400 Cr MoM) while gross advances grew at a calibrated 7.6% YoY, accelerating LDR normalization ahead of street consensus.',
      earningsReadThrough:
        'Granular retail deposit mobilization removes the primary post-merger overhang, setting up FY28 loan growth re-acceleration and 15 bps NIM stability.',
      filingRef: 'NSE/REG30/HDFCBANK/2026-11-04',
      parserSource: 'SEED',
    },
    {
      id: 'reg30_preq_bajfinance',
      timestampIst: '05 Nov, 18:10 IST',
      dateIso: '2026-11-05',
      exchange: 'NSE',
      ticker: 'BAJFINANCE',
      companyName: 'Bajaj Finance Ltd',
      category: 'Pre-Quarter Business Updates',
      headline: 'Provisional Update: AUM grows +28.4% YoY to ₹3.82 Lakh Cr; New Loans Booked up +16% YoY',
      keyMetricLabel: 'Provisional AUM',
      keyMetricValue: '₹3.82 Lakh Cr (+28.4% YoY)',
      secondaryMetrics: [
        { label: 'Customer Franchise', value: '94.2M (+3.9M QoQ)' },
        { label: 'Deposits Book', value: '₹67,800 Cr (+21% YoY)' },
        { label: 'Credit Cost Watch', value: '~204 bps Run-Rate' },
      ],
      impact: 'IN-LINE',
      filingSummary:
        'Bajaj Finance reported provisional AUM of ₹3,82,400 Cr (+28.4% YoY) with 10.1 million new loans booked. Deposit book rose 21% YoY to ₹67,800 Cr, though management flagged ongoing collection vigilance in rural B2C unsecured loans.',
      earningsReadThrough:
        'AUM compounding remains elite, but stock re-rating hinges on rural B2C bounce rates stabilizing below 200 bps credit cost in Q3 results.',
      filingRef: 'NSE/REG30/BAJFINANCE/2026-11-05',
      parserSource: 'SEED',
    },

    // =========================================================================
    // STREAM 4: ORDER WINS & CAPEX (2)
    // =========================================================================
    {
      id: 'reg30_order_lt',
      timestampIst: '19 Nov, 13:18 IST',
      dateIso: '2026-11-19',
      exchange: 'NSE',
      ticker: 'LT',
      companyName: 'Larsen & Toubro Ltd',
      category: 'Order Wins & Capex',
      headline: 'L&T Hydrocarbon & Renewables bags "Ultra-Mega" ₹16,400 Cr offshore EPC & HVDC grid contract in Middle East',
      keyMetricLabel: 'Contract Value',
      keyMetricValue: '₹16,400 Cr (7.1% of TTM Rev)',
      secondaryMetrics: [
        { label: 'Client / Region', value: 'GCC Sovereign Energy' },
        { label: 'Execution Window', value: '36 Months (FY27–29)' },
        { label: 'Order Book', value: '₹5.26 Lakh Cr' },
      ],
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'L&T Energy Hydrocarbon and Power T&D verticals secured an ultra-mega (>₹15,000 Cr) EPC package covering offshore gas compression platforms and 500 kV HVDC substation grid integration, representing 7.1% of trailing consolidated revenue.',
      earningsReadThrough:
        'Pushes FY27 YTD order inflow well ahead of 10% YoY guidance; international fixed-price contracts carry 10–11% core E&C EBITDA margins with milestone advances.',
      filingRef: 'NSE/REG30/LT/2026-11-19',
      parserSource: 'SEED',
    },
    {
      id: 'reg30_order_bel',
      timestampIst: '21 Nov, 15:05 IST',
      dateIso: '2026-11-21',
      exchange: 'BSE',
      ticker: 'BEL',
      companyName: 'Bharat Electronics Ltd',
      category: 'Order Wins & Capex',
      headline: 'Receives ₹4,860 Cr Defence MoD orders for Ashwini LLTR Radars, EW Suites & Akash Fire Control Systems',
      keyMetricLabel: 'Defence Order Win',
      keyMetricValue: '₹4,860 Cr (23.4% of TTM Rev)',
      secondaryMetrics: [
        { label: 'Client', value: 'Ministry of Defence (GoI)' },
        { label: 'Execution Timeline', value: '24–30 Months' },
        { label: 'YTD Inflows', value: '₹14,920 Cr (60% of FY27)' },
      ],
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'Bharat Electronics disclosed ₹4,860 Cr of fresh indigenous radar and electronic warfare orders from the Indian Army and Air Force, taking total executable order backlog to ₹79,400 Cr (~3.8x trailing revenue).',
      earningsReadThrough:
        'High-indigenization radar programs carry 24–26% EBITDA margins, underpinning 17–19% FY27–FY28 EPS CAGR visibility with zero balance-sheet debt.',
      filingRef: 'BSE/REG30/BEL/2026-11-21',
      parserSource: 'SEED',
    },

    // =========================================================================
    // STREAM 5: USFDA & REGULATORY (1)
    // =========================================================================
    {
      id: 'reg30_usfda_sunpharma',
      timestampIst: '24 Nov, 08:30 IST',
      dateIso: '2026-11-24',
      exchange: 'NSE',
      ticker: 'SUNPHARMA',
      companyName: 'Sun Pharmaceutical Inds',
      category: 'USFDA & Regulatory',
      headline: 'USFDA grants EIR (VAI Clearance) for Dadra Formulation Facility & Final ANDA Approval for $640M Oncology Injectable',
      keyMetricLabel: 'USFDA Clearance',
      keyMetricValue: 'EIR Received · $640M TAM',
      secondaryMetrics: [
        { label: 'Facility Status', value: 'VAI / EIR Cleared' },
        { label: 'Pending ANDAs', value: '14 Filings Unlocked' },
        { label: 'Addressable Market', value: 'IQVIA MAT $640M' },
      ],
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'Sun Pharma received the Establishment Inspection Report (EIR) with Voluntary Action Indicated (VAI) status from USFDA for its Dadra formulation site alongside final approval for a complex liposomal oncology injectable (IQVIA US TAM: $640M).',
      earningsReadThrough:
        'Removes regulatory overhang on 14 pending US filings from Dadra and adds ~$35–$45M high-margin FY28 US generic revenue (~1.8% EPS accretion).',
      filingRef: 'NSE/REG30/SUNPHARMA/2026-11-24',
      parserSource: 'SEED',
    },

    // =========================================================================
    // STREAM 6: M&A & RESTRUCTURING — SEBI LODR REG. 30 ANNEXURE-A (6)
    // =========================================================================
    {
      id: 'reg30_ma_bajajfinsv',
      timestampIst: '24 Nov, 18:15 IST',
      dateIso: '2026-11-24',
      exchange: 'NSE',
      ticker: 'BAJAJFINSV',
      companyName: 'Bajaj Finserv Ltd',
      category: 'M&A & Restructuring',
      headline: 'SEBI Reg. 30 Annexure-A: Acquires Allianz SE’s 26% stake in BAGIC & BALIC insurance JVs for ₹24,180 Cr',
      keyMetricLabel: 'Deal Value / Stake',
      keyMetricValue: '₹24,180 Cr · 26% → 100%',
      secondaryMetrics: [
        { label: 'Structure', value: '100% Buyout (JV Exit)' },
        { label: 'Payment', value: 'All-Cash' },
        { label: 'Approvals', value: 'IRDAI · CCI' },
      ],
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'Bajaj Finserv and Bajaj Group entities signed definitive Share Purchase Agreements to acquire Allianz SE’s 26% equity stakes in Bajaj Allianz General Insurance (BAGIC) and Bajaj Allianz Life Insurance (BALIC), lifting Bajaj ownership to 100%.',
      earningsReadThrough:
        'Valued at ~1.9x combined Embedded Value / 2.2x trailing GWP — immediately eliminates JV partner veto constraints, unlocks standalone branding & reinsurance flexibility, and adds +6.4% to FY28 consolidated EPS.',
      filingRef: 'NSE/LODR30-ANNX-A/BAJAJFINSV/2026-11-24',
      parserSource: 'SEED',
      maDetails: {
        dealStructure: '100% Buyout',
        acquirerTicker: 'BAJAJFINSV',
        acquirerName: 'Bajaj Finserv Ltd',
        targetEntity: 'BAGIC & BALIC (Allianz 26% JV Stake)',
        targetSector: 'General & Life Insurance',
        considerationCr: 24180,
        considerationDisplay: '₹24,180 Cr',
        paymentMode: 'All-Cash',
        stakeAcquiredPct: 26.0,
        postDealHoldingPct: 100.0,
        targetTrailingRevenueCr: 43200,
        impliedEvSalesMultiple: '2.15x GWP / 1.9x EV',
        relatedPartyFlag: "Arm's Length Non-RPT",
        requiredApprovals: ['IRDAI', 'CCI'],
        indicativeClosingQuarter: 'Q2 FY28',
        epsAccretionSynergyNote:
          'Accretive +6.4% to FY28E consolidated EPS; eliminates JV exclusivity clauses and enables independent bancassurance & global health-tech partnerships.',
      },
    },
    {
      id: 'reg30_ma_reliance',
      timestampIst: '22 Nov, 17:40 IST',
      dateIso: '2026-11-22',
      exchange: 'NSE',
      ticker: 'RELIANCE',
      companyName: 'Reliance Industries Ltd',
      category: 'M&A & Restructuring',
      headline: 'SEBI Reg. 30 Annexure-A: Reliance Retail forms ₹8,650 Cr Strategic JV & acquires 60% in Metro Cash & Carry India B2B logistics expansion',
      keyMetricLabel: 'Deal Value / Stake',
      keyMetricValue: '₹8,650 Cr · 60% Majority JV',
      secondaryMetrics: [
        { label: 'Structure', value: 'Joint Venture' },
        { label: 'Implied EV/Sales', value: '1.12x TTM Sales' },
        { label: 'Approvals', value: 'CCI' },
      ],
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'Reliance Retail Ventures Ltd (RRVL) disclosed a binding Joint Venture & slump-asset integration agreement committing ₹8,650 Cr for a 60% controlling stake in a pan-India automated cold-chain & B2B kirana fulfillment network.',
      earningsReadThrough:
        'Reduces JioMart & Smart Bazaar last-mile logistics cost by ~90 bps over 6 quarters and adds ₹12,800 Cr annual B2B GMV throughput.',
      filingRef: 'NSE/LODR30-ANNX-A/RELIANCE/2026-11-22',
      parserSource: 'SEED',
      maDetails: {
        dealStructure: 'Joint Venture',
        acquirerTicker: 'RELIANCE',
        acquirerName: 'Reliance Industries Ltd (RRVL)',
        targetEntity: 'IndusCold B2B Kirana Fulfillment JV',
        targetSector: 'Retail Logistics & Cold-Chain',
        considerationCr: 8650,
        considerationDisplay: '₹8,650 Cr',
        paymentMode: 'All-Cash',
        stakeAcquiredPct: 60.0,
        postDealHoldingPct: 60.0,
        targetTrailingRevenueCr: 12850,
        impliedEvSalesMultiple: '1.12x EV/Sales',
        relatedPartyFlag: "Arm's Length Non-RPT",
        requiredApprovals: ['CCI'],
        indicativeClosingQuarter: 'Q4 FY27',
        epsAccretionSynergyNote:
          'Neutral FY27E, +1.9% RRVL EBITDA margin accretion by FY28E via automated dark-store fulfillment and 90 bps freight synergy.',
      },
    },
    {
      id: 'reg30_ma_sunpharma',
      timestampIst: '20 Nov, 19:05 IST',
      dateIso: '2026-11-20',
      exchange: 'NSE',
      ticker: 'SUNPHARMA',
      companyName: 'Sun Pharmaceutical Inds',
      category: 'M&A & Restructuring',
      headline: 'SEBI Reg. 30 Annexure-A: 100% All-Cash Buyout of US Specialty Dermatology Biotech (Checkpoint Therapeutics) for ₹3,120 Cr ($355M)',
      keyMetricLabel: 'Deal Value / EV/Sales',
      keyMetricValue: '₹3,120 Cr · 100% Buyout',
      secondaryMetrics: [
        { label: 'Payment', value: 'All-Cash ($355M)' },
        { label: 'Target Asset', value: 'FDA-Approved Unloxcyt' },
        { label: 'Closing', value: 'Q4 FY27' },
      ],
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'Sun Pharma entered into a definitive merger agreement to acquire 100% of Checkpoint Therapeutics Inc. for $355M upfront cash (~₹3,120 Cr) plus contingent value rights, adding FDA-approved anti-PD-L1 immunotherapy Unloxcyt to its US onco-dermatology portfolio.',
      earningsReadThrough:
        'Leverages Sun’s existing US specialty dermatology sales force with minimal incremental SG&A; projected peak sales of $220M+ make the deal EPS-accretive from FY29 (+2.8%).',
      filingRef: 'NSE/LODR30-ANNX-A/SUNPHARMA/2026-11-20',
      parserSource: 'SEED',
      maDetails: {
        dealStructure: '100% Buyout',
        acquirerTicker: 'SUNPHARMA',
        acquirerName: 'Sun Pharmaceutical Inds',
        targetEntity: 'Checkpoint Therapeutics Inc. (US)',
        targetSector: 'Specialty Onco-Dermatology',
        considerationCr: 3120,
        considerationDisplay: '₹3,120 Cr ($355M)',
        paymentMode: 'All-Cash',
        stakeAcquiredPct: 100.0,
        postDealHoldingPct: 100.0,
        targetTrailingRevenueCr: 410,
        impliedEvSalesMultiple: '7.6x TTM / 1.7x Peak',
        relatedPartyFlag: "Arm's Length Non-RPT",
        requiredApprovals: ['CCI', 'USFDA', 'Shareholders'],
        indicativeClosingQuarter: 'Q4 FY27',
        epsAccretionSynergyNote:
          'Mildly dilutive (-0.8%) in FY27E due to commercial ramp; strongly accretive (+2.8% EPS) by FY29E via existing US dermatology field-force overlap.',
      },
    },
    {
      id: 'reg30_ma_tatamotors',
      timestampIst: '18 Nov, 16:30 IST',
      dateIso: '2026-11-18',
      exchange: 'BSE',
      ticker: 'TATAMOTORS',
      companyName: 'Tata Motors Ltd',
      category: 'M&A & Restructuring',
      headline: 'SEBI Reg. 30 Annexure-A: NCLT Convened Scheme of Demerger — Commercial Vehicles & PV/EV/JLR Mirror 1:1 Split',
      keyMetricLabel: 'Demerger Swap Ratio',
      keyMetricValue: '1:1 Mirror Demerger · NCLT',
      secondaryMetrics: [
        { label: 'Structure', value: 'Demerger / Scheme' },
        { label: 'CV Revenue', value: '₹78,800 Cr TTM' },
        { label: 'Listing Target', value: 'Q1 FY28' },
      ],
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'Tata Motors filed NCLT shareholder meeting notice for its composite Scheme of Arrangement demerging the Commercial Vehicles business (₹78,800 Cr TTM revenue) into a separately listed entity on a 1:1 mirror shareholding basis alongside the PV, EV, and JLR entity.',
      earningsReadThrough:
        'Eliminates conglomerate holding discount (~12–15%); allows pure-play EV/JLR re-rating while domestic CV commands standalone ~11–12x EV/EBITDA peer multiples.',
      filingRef: 'BSE/LODR30-ANNX-A/TATAMOTORS/2026-11-18',
      parserSource: 'SEED',
      maDetails: {
        dealStructure: 'Demerger / Scheme',
        acquirerTicker: 'TATAMOTORS',
        acquirerName: 'Tata Motors Ltd',
        targetEntity: 'Tata Motors Commercial Vehicles Ltd (Demerged Co.)',
        targetSector: 'Commercial Vehicles & Mobility',
        considerationCr: null,
        considerationDisplay: 'Mirror 1:1 Share Entitlement',
        paymentMode: 'Share Swap',
        swapRatio: '1:1 (1 CV share per 1 TML share)',
        stakeAcquiredPct: 100.0,
        postDealHoldingPct: 100.0,
        targetTrailingRevenueCr: 78800,
        impliedEvSalesMultiple: '1.35x Implied CV EV/Sales',
        relatedPartyFlag: 'RPT (Audit Committee Approved)',
        requiredApprovals: ['NCLT', 'SEBI', 'Shareholders'],
        indicativeClosingQuarter: 'Q1 FY28',
        epsAccretionSynergyNote:
          'SOTP value unlock estimated at ₹115–₹140/share (+14% vs CMP) as net-cash domestic CV decouples from JLR China cyclicality.',
      },
    },
    {
      id: 'reg30_ma_lt',
      timestampIst: '15 Nov, 14:22 IST',
      dateIso: '2026-11-15',
      exchange: 'NSE',
      ticker: 'LT',
      companyName: 'Larsen & Toubro Ltd',
      category: 'M&A & Restructuring',
      headline: 'SEBI Reg. 30 Annexure-A: Acquires 21% Strategic Stake in E2E Networks (Sovereign AI Cloud) for ₹1,407 Cr',
      keyMetricLabel: 'Strategic Stake',
      keyMetricValue: '₹1,407 Cr · 21.0% Stake',
      secondaryMetrics: [
        { label: 'Structure', value: 'Strategic Stake' },
        { label: 'Payment', value: 'All-Cash Preferential' },
        { label: 'Synergy', value: 'L&T Vyoma Data Centers' },
      ],
      impact: 'IN-LINE',
      filingSummary:
        'Larsen & Toubro disclosed an investment of ₹1,407 Cr (primary preferential allotment + secondary purchase) to acquire a 21% strategic stake in listed GPU cloud provider E2E Networks Ltd to accelerate its L&T Vyoma sovereign AI cloud platform.',
      earningsReadThrough:
        'Immaterial near-term EPS impact (<0.2%), but strategically de-risks utilization of L&T’s 90 MW Chennai/Mumbai hyperscale data centers.',
      filingRef: 'NSE/LODR30-ANNX-A/LT/2026-11-15',
      parserSource: 'SEED',
      maDetails: {
        dealStructure: 'Strategic Stake',
        acquirerTicker: 'LT',
        acquirerName: 'Larsen & Toubro Ltd',
        targetEntity: 'E2E Networks Ltd (GPU Cloud)',
        targetSector: 'AI Infrastructure & Cloud',
        considerationCr: 1407,
        considerationDisplay: '₹1,407 Cr',
        paymentMode: 'All-Cash',
        stakeAcquiredPct: 21.0,
        postDealHoldingPct: 21.0,
        targetTrailingRevenueCr: 168,
        impliedEvSalesMultiple: '39.8x TTM / 9.2x FY27E',
        relatedPartyFlag: "Arm's Length Non-RPT",
        requiredApprovals: ['SEBI', 'Shareholders'],
        indicativeClosingQuarter: 'Q3 FY27',
        epsAccretionSynergyNote:
          'EPS-neutral in FY27E; accelerates GPU-as-a-Service anchor tenancy across L&T Vyoma data centers with >22% target project IRR.',
      },
    },
    {
      id: 'reg30_ma_itc',
      timestampIst: '12 Nov, 17:10 IST',
      dateIso: '2026-11-12',
      exchange: 'NSE',
      ticker: 'ITC',
      companyName: 'ITC Ltd',
      category: 'M&A & Restructuring',
      headline: 'SEBI Reg. 30 Annexure-A: Slump Sale & Divestment of Non-Core Paperboard Packaging Unit for ₹1,940 Cr',
      keyMetricLabel: 'Slump Sale Value',
      keyMetricValue: '₹1,940 Cr · All-Cash Exit',
      secondaryMetrics: [
        { label: 'Structure', value: 'Slump Sale' },
        { label: 'ROCE Lift', value: '+140 bps Consolidated' },
        { label: 'Approvals', value: 'CCI' },
      ],
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'ITC approved the slump sale of its legacy low-margin commodity corrugated packaging unit (TTM revenue ₹2,180 Cr, EBIT margin 5.8%) for ₹1,940 Cr cash, sharpening capital allocation toward high-ROCE FMCG Foods and value-added specialty boards.',
      earningsReadThrough:
        'Unlocks ₹1,940 Cr free cash (+₹1.55/share cash accretion) and lifts consolidated ROCE by ~140 bps upon closing in Q4 FY27.',
      filingRef: 'NSE/LODR30-ANNX-A/ITC/2026-11-12',
      parserSource: 'SEED',
      maDetails: {
        dealStructure: 'Slump Sale',
        acquirerTicker: 'ITC',
        acquirerName: 'ITC Ltd (Divestment)',
        targetEntity: 'Commodity Corrugated Packaging Division',
        targetSector: 'Industrial Packaging',
        considerationCr: 1940,
        considerationDisplay: '₹1,940 Cr',
        paymentMode: 'All-Cash',
        stakeAcquiredPct: 100.0,
        postDealHoldingPct: 0.0,
        targetTrailingRevenueCr: 2180,
        impliedEvSalesMultiple: '0.89x EV/Sales',
        relatedPartyFlag: "Arm's Length Non-RPT",
        requiredApprovals: ['CCI'],
        indicativeClosingQuarter: 'Q4 FY27',
        epsAccretionSynergyNote:
          'ROCE-accretive (+140 bps) and EPS-accretive (+0.9% FY28E) as treasury yield on ₹1,940 Cr cash exceeds divested unit’s 5.8% EBIT margin.',
      },
    },

    // =========================================================================
    // STREAM 7: KMP & PROMOTER TRADES — SEBI PIT REG. 7(2) FORM C (12)
    // Includes 2+ KMP Open-Market Buy Clusters within 30d on HDFCBANK & SUNPHARMA,
    // plus OPEN MARKET SELL, ESOP ALLOTMENT (excluded from ratio), & INTER-SE TRANSFER.
    // =========================================================================
    {
      id: 'reg30_pit_01',
      timestampIst: '24 Nov, 19:12 IST',
      dateIso: '2026-11-24',
      exchange: 'NSE',
      ticker: 'HDFCBANK',
      companyName: 'HDFC Bank Ltd',
      category: 'KMP & Promoter Trades',
      headline: 'SEBI PIT Form C: MD & CEO Sashidhar Jagdishan buys 45,000 shares (₹8.01 Cr) in open market',
      keyMetricLabel: 'Open Market Buy',
      keyMetricValue: '₹8.01 Cr @ ₹1,780.00',
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'MD & CEO Sashidhar Jagdishan disclosed open-market purchase of 45,000 equity shares of HDFC Bank on NSE at an average price of ₹1,780.00/sh under SEBI PIT Reg. 7(2) Form C.',
      earningsReadThrough:
        'Second senior KMP open-market purchase in 18 days — high-conviction management alignment ahead of LDR normalization.',
      filingRef: 'NSE/PIT-FORMC/HDFCBANK/2026-11-24',
      parserSource: 'SEED',
      insiderTrade: {
        id: 'pit_01',
        disclosureDate: '24 Nov 2026',
        disclosureDateIso: '2026-11-24',
        ticker: 'HDFCBANK',
        companyName: 'HDFC Bank Ltd',
        insiderName: 'Sashidhar Jagdishan',
        role: 'MD & CEO',
        isKmpOrDirector: true,
        action: 'OPEN MARKET BUY',
        quantity: 45000,
        avgPriceInr: 1780.0,
        dealValueCr: 8.01,
        preHoldingPct: 0.018,
        postHoldingPct: 0.019,
        exchange: 'NSE',
        formRef: 'Form C / 7(2)',
      },
    },
    {
      id: 'reg30_pit_02',
      timestampIst: '18 Nov, 18:45 IST',
      dateIso: '2026-11-18',
      exchange: 'NSE',
      ticker: 'HDFCBANK',
      companyName: 'HDFC Bank Ltd',
      category: 'KMP & Promoter Trades',
      headline: 'SEBI PIT Form C: CFO Srinivasan Vaidyanathan buys 28,000 shares (₹4.93 Cr) in open market',
      keyMetricLabel: 'Open Market Buy',
      keyMetricValue: '₹4.93 Cr @ ₹1,761.50',
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'CFO Srinivasan Vaidyanathan acquired 28,000 equity shares via NSE open market at ₹1,761.50/sh, lifting direct shareholding alongside the MD & CEO purchase.',
      earningsReadThrough:
        'Combined MD + CFO open-market cluster buy (₹12.94 Cr in <30 days) signals confidence in deposit momentum and HDB IPO unlock.',
      filingRef: 'NSE/PIT-FORMC/HDFCBANK/2026-11-18',
      parserSource: 'SEED',
      insiderTrade: {
        id: 'pit_02',
        disclosureDate: '18 Nov 2026',
        disclosureDateIso: '2026-11-18',
        ticker: 'HDFCBANK',
        companyName: 'HDFC Bank Ltd',
        insiderName: 'Srinivasan Vaidyanathan',
        role: 'CFO',
        isKmpOrDirector: true,
        action: 'OPEN MARKET BUY',
        quantity: 28000,
        avgPriceInr: 1761.5,
        dealValueCr: 4.93,
        preHoldingPct: 0.009,
        postHoldingPct: 0.01,
        exchange: 'NSE',
        formRef: 'Form C / 7(2)',
      },
    },
    {
      id: 'reg30_pit_03',
      timestampIst: '11 Nov, 17:30 IST',
      dateIso: '2026-11-11',
      exchange: 'BSE',
      ticker: 'HDFCBANK',
      companyName: 'HDFC Bank Ltd',
      category: 'KMP & Promoter Trades',
      headline: 'SEBI PIT Form C: Whole-Time Director Kaizad Bharucha buys 22,500 shares (₹3.91 Cr) in open market',
      keyMetricLabel: 'Open Market Buy',
      keyMetricValue: '₹3.91 Cr @ ₹1,738.00',
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'Deputy Managing Director Kaizad Bharucha bought 22,500 shares in the open market on BSE, forming a 3-executive KMP cluster buy on HDFCBANK.',
      earningsReadThrough:
        'Three distinct C-suite KMP open-market buys totaling ₹16.85 Cr within 14 days represent the strongest insider cluster signal in Nifty 50 BFSI.',
      filingRef: 'BSE/PIT-FORMC/HDFCBANK/2026-11-11',
      parserSource: 'SEED',
      insiderTrade: {
        id: 'pit_03',
        disclosureDate: '11 Nov 2026',
        disclosureDateIso: '2026-11-11',
        ticker: 'HDFCBANK',
        companyName: 'HDFC Bank Ltd',
        insiderName: 'Kaizad Bharucha',
        role: 'Whole-Time Director',
        isKmpOrDirector: true,
        action: 'OPEN MARKET BUY',
        quantity: 22500,
        avgPriceInr: 1738.0,
        dealValueCr: 3.91,
        preHoldingPct: 0.022,
        postHoldingPct: 0.023,
        exchange: 'BSE',
        formRef: 'Form C / 7(2)',
      },
    },
    {
      id: 'reg30_pit_04',
      timestampIst: '23 Nov, 18:20 IST',
      dateIso: '2026-11-23',
      exchange: 'NSE',
      ticker: 'SUNPHARMA',
      companyName: 'Sun Pharmaceutical Inds',
      category: 'KMP & Promoter Trades',
      headline: 'SEBI PIT Form C: Whole-Time Director Aalok Shanghvi buys 65,000 shares (₹11.97 Cr) in open market',
      keyMetricLabel: 'Open Market Buy',
      keyMetricValue: '₹11.97 Cr @ ₹1,841.50',
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'Whole-Time Director Aalok Shanghvi acquired 65,000 shares via open market on NSE immediately after Q2 trading window opening.',
      earningsReadThrough:
        'Clusters with CFO open-market purchase to signal conviction in Global Specialty pipeline & Dadra EIR resolution.',
      filingRef: 'NSE/PIT-FORMC/SUNPHARMA/2026-11-23',
      parserSource: 'SEED',
      insiderTrade: {
        id: 'pit_04',
        disclosureDate: '23 Nov 2026',
        disclosureDateIso: '2026-11-23',
        ticker: 'SUNPHARMA',
        companyName: 'Sun Pharmaceutical Inds',
        insiderName: 'Aalok Shanghvi',
        role: 'Whole-Time Director',
        isKmpOrDirector: true,
        action: 'OPEN MARKET BUY',
        quantity: 65000,
        avgPriceInr: 1841.5,
        dealValueCr: 11.97,
        preHoldingPct: 0.12,
        postHoldingPct: 0.123,
        exchange: 'NSE',
        formRef: 'Form C / 7(2)',
      },
    },
    {
      id: 'reg30_pit_05',
      timestampIst: '19 Nov, 17:55 IST',
      dateIso: '2026-11-19',
      exchange: 'NSE',
      ticker: 'SUNPHARMA',
      companyName: 'Sun Pharmaceutical Inds',
      category: 'KMP & Promoter Trades',
      headline: 'SEBI PIT Form C: CFO C.S. Muralidharan buys 18,000 shares (₹3.29 Cr) in open market',
      keyMetricLabel: 'Open Market Buy',
      keyMetricValue: '₹3.29 Cr @ ₹1,828.00',
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'CFO C.S. Muralidharan disclosed open-market purchase of 18,000 equity shares at ₹1,828.00/sh under Form C.',
      earningsReadThrough:
        'Triggers HIGH-CONVICTION KMP CLUSTER BUY badge on SUNPHARMA (2 distinct KMPs, ₹15.26 Cr within 30 days).',
      filingRef: 'NSE/PIT-FORMC/SUNPHARMA/2026-11-19',
      parserSource: 'SEED',
      insiderTrade: {
        id: 'pit_05',
        disclosureDate: '19 Nov 2026',
        disclosureDateIso: '2026-11-19',
        ticker: 'SUNPHARMA',
        companyName: 'Sun Pharmaceutical Inds',
        insiderName: 'C.S. Muralidharan',
        role: 'CFO',
        isKmpOrDirector: true,
        action: 'OPEN MARKET BUY',
        quantity: 18000,
        avgPriceInr: 1828.0,
        dealValueCr: 3.29,
        preHoldingPct: 0.004,
        postHoldingPct: 0.005,
        exchange: 'NSE',
        formRef: 'Form C / 7(2)',
      },
    },
    {
      id: 'reg30_pit_06',
      timestampIst: '22 Nov, 18:10 IST',
      dateIso: '2026-11-22',
      exchange: 'NSE',
      ticker: 'HINDALCO',
      companyName: 'Hindalco Industries Ltd',
      category: 'KMP & Promoter Trades',
      headline: 'SEBI PIT Form C: MD Satish Pai buys 95,000 shares (₹6.76 Cr) via NSE open market',
      keyMetricLabel: 'Open Market Buy',
      keyMetricValue: '₹6.76 Cr @ ₹711.60',
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'Managing Director Satish Pai purchased 95,000 equity shares of Hindalco Industries in the open market at ₹711.60/sh.',
      earningsReadThrough:
        'Signals management confidence in India upstream aluminium spreads and Novelis Bay Minette capex execution.',
      filingRef: 'NSE/PIT-FORMC/HINDALCO/2026-11-22',
      parserSource: 'SEED',
      insiderTrade: {
        id: 'pit_06',
        disclosureDate: '22 Nov 2026',
        disclosureDateIso: '2026-11-22',
        ticker: 'HINDALCO',
        companyName: 'Hindalco Industries Ltd',
        insiderName: 'Satish Pai',
        role: 'MD & CEO',
        isKmpOrDirector: true,
        action: 'OPEN MARKET BUY',
        quantity: 95000,
        avgPriceInr: 711.6,
        dealValueCr: 6.76,
        preHoldingPct: 0.031,
        postHoldingPct: 0.035,
        exchange: 'NSE',
        formRef: 'Form C / 7(2)',
      },
    },
    {
      id: 'reg30_pit_07',
      timestampIst: '21 Nov, 19:02 IST',
      dateIso: '2026-11-21',
      exchange: 'BSE',
      ticker: 'HINDZINC',
      companyName: 'Hindustan Zinc Ltd',
      category: 'KMP & Promoter Trades',
      headline: 'SEBI PIT Form C: Vedanta Ltd (Promoter Group) sells 2.10 Cr shares (₹1,108.8 Cr) via open market block',
      keyMetricLabel: 'Promoter Open Sell',
      keyMetricValue: '₹1,108.8 Cr @ ₹528.00',
      impact: 'MISS / CAUTIOUS',
      filingSummary:
        'Promoter entity Vedanta Ltd disclosed open-market sale of 2,10,00,000 shares (0.49% equity) at ₹528.00/sh to trim HoldCo debt, reducing promoter stake from 63.89% to 63.40%.',
      earningsReadThrough:
        'Reinforces near-term promoter supply overhang despite strong zinc/silver fundamentals and $1,038/t CoP.',
      filingRef: 'BSE/PIT-FORMC/HINDZINC/2026-11-21',
      parserSource: 'SEED',
      insiderTrade: {
        id: 'pit_07',
        disclosureDate: '21 Nov 2026',
        disclosureDateIso: '2026-11-21',
        ticker: 'HINDZINC',
        companyName: 'Hindustan Zinc Ltd',
        insiderName: 'Vedanta Ltd (Promoter)',
        role: 'Promoter Group',
        isKmpOrDirector: false,
        action: 'OPEN MARKET SELL',
        quantity: 21000000,
        avgPriceInr: 528.0,
        dealValueCr: 1108.8,
        preHoldingPct: 63.89,
        postHoldingPct: 63.4,
        exchange: 'BSE',
        formRef: 'Form C / 7(2)',
      },
    },
    {
      id: 'reg30_pit_08',
      timestampIst: '20 Nov, 16:40 IST',
      dateIso: '2026-11-20',
      exchange: 'NSE',
      ticker: 'PERSISTENT',
      companyName: 'Persistent Systems Ltd',
      category: 'KMP & Promoter Trades',
      headline: 'SEBI PIT Form C: CEO Sandeep Kalra exercises routine ESOP Allotment of 35,000 shares (₹20.2 Cr notional)',
      keyMetricLabel: 'ESOP Allotment',
      keyMetricValue: '35,000 sh (Excluded from Ratio)',
      impact: 'IN-LINE',
      filingSummary:
        'CEO & Executive Director Sandeep Kalra disclosed routine vesting and allotment of 35,000 shares under the approved ESOP 2017 plan. Automatically excluded from open-market buy/sell sentiment ratios.',
      earningsReadThrough:
        'Non-directional compensation vesting event; watch subsequent 90-day retention rather than treating ESOP allotment as an open-market buy.',
      filingRef: 'NSE/PIT-FORMC/PERSISTENT/2026-11-20',
      parserSource: 'SEED',
      insiderTrade: {
        id: 'pit_08',
        disclosureDate: '20 Nov 2026',
        disclosureDateIso: '2026-11-20',
        ticker: 'PERSISTENT',
        companyName: 'Persistent Systems Ltd',
        insiderName: 'Sandeep Kalra',
        role: 'MD & CEO',
        isKmpOrDirector: true,
        action: 'ESOP ALLOTMENT',
        quantity: 35000,
        avgPriceInr: 5770.0,
        dealValueCr: 20.2,
        preHoldingPct: 0.41,
        postHoldingPct: 0.43,
        exchange: 'NSE',
        formRef: 'Form C / 7(2)',
      },
    },
    {
      id: 'reg30_pit_09',
      timestampIst: '17 Nov, 18:15 IST',
      dateIso: '2026-11-17',
      exchange: 'NSE',
      ticker: 'ICICIBANK',
      companyName: 'ICICI Bank Ltd',
      category: 'KMP & Promoter Trades',
      headline: 'SEBI PIT Form C: Executive Director Rakesh Jha executes routine ESOP Allotment of 1,10,000 shares',
      keyMetricLabel: 'ESOP Allotment',
      keyMetricValue: '1,10,000 sh (Routine ESOP)',
      impact: 'IN-LINE',
      filingSummary:
        'Whole-Time Director Rakesh Jha exercised vested employee stock options (1,10,000 shares) under ICICI Bank ESOS. Excluded from open-market sentiment ratio calculation.',
      earningsReadThrough:
        'Routine senior leadership ESOP exercise with no open-market disposal.',
      filingRef: 'NSE/PIT-FORMC/ICICIBANK/2026-11-17',
      parserSource: 'SEED',
      insiderTrade: {
        id: 'pit_09',
        disclosureDate: '17 Nov 2026',
        disclosureDateIso: '2026-11-17',
        ticker: 'ICICIBANK',
        companyName: 'ICICI Bank Ltd',
        insiderName: 'Rakesh Jha',
        role: 'Whole-Time Director',
        isKmpOrDirector: true,
        action: 'ESOP ALLOTMENT',
        quantity: 110000,
        avgPriceInr: 1312.0,
        dealValueCr: 14.43,
        preHoldingPct: 0.015,
        postHoldingPct: 0.017,
        exchange: 'NSE',
        formRef: 'Form C / 7(2)',
      },
    },
    {
      id: 'reg30_pit_10',
      timestampIst: '16 Nov, 17:12 IST',
      dateIso: '2026-11-16',
      exchange: 'NSE',
      ticker: 'BAJFINANCE',
      companyName: 'Bajaj Finance Ltd',
      category: 'KMP & Promoter Trades',
      headline: 'SEBI PIT Form C: Independent Director Anami Roy buys 3,200 shares (₹2.18 Cr) in open market',
      keyMetricLabel: 'Open Market Buy',
      keyMetricValue: '₹2.18 Cr @ ₹6,812.50',
      impact: 'BEAT / POSITIVE',
      filingSummary:
        'Independent Director Anami Roy purchased 3,200 shares of Bajaj Finance on NSE open market following the 200-DMA pullback.',
      earningsReadThrough:
        'Constructive board-level dip buying near 4.8x P/B (~23x Fwd P/E) valuation support.',
      filingRef: 'NSE/PIT-FORMC/BAJFINANCE/2026-11-16',
      parserSource: 'SEED',
      insiderTrade: {
        id: 'pit_10',
        disclosureDate: '16 Nov 2026',
        disclosureDateIso: '2026-11-16',
        ticker: 'BAJFINANCE',
        companyName: 'Bajaj Finance Ltd',
        insiderName: 'Anami N. Roy',
        role: 'Independent Director',
        isKmpOrDirector: true,
        action: 'OPEN MARKET BUY',
        quantity: 3200,
        avgPriceInr: 6812.5,
        dealValueCr: 2.18,
        preHoldingPct: 0.001,
        postHoldingPct: 0.002,
        exchange: 'NSE',
        formRef: 'Form C / 7(2)',
      },
    },
    {
      id: 'reg30_pit_11',
      timestampIst: '15 Nov, 16:50 IST',
      dateIso: '2026-11-15',
      exchange: 'BSE',
      ticker: 'TCS',
      companyName: 'Tata Consultancy Services',
      category: 'KMP & Promoter Trades',
      headline: 'SEBI PIT Form C: Company Secretary Yashaswin Sheth buys 1,850 shares (₹0.79 Cr) in open market',
      keyMetricLabel: 'Open Market Buy',
      keyMetricValue: '₹0.79 Cr @ ₹4,270.00',
      impact: 'IN-LINE',
      filingSummary:
        'Company Secretary & Compliance Officer Yashaswin Sheth disclosed open-market purchase of 1,850 equity shares on BSE.',
      earningsReadThrough:
        'Small-ticket KMP open-market purchase consistent with steady Q2 TCV ($9.8B) and margin recovery.',
      filingRef: 'BSE/PIT-FORMC/TCS/2026-11-15',
      parserSource: 'SEED',
      insiderTrade: {
        id: 'pit_11',
        disclosureDate: '15 Nov 2026',
        disclosureDateIso: '2026-11-15',
        ticker: 'TCS',
        companyName: 'Tata Consultancy Services',
        insiderName: 'Yashaswin Sheth',
        role: 'Company Secretary',
        isKmpOrDirector: true,
        action: 'OPEN MARKET BUY',
        quantity: 1850,
        avgPriceInr: 4270.0,
        dealValueCr: 0.79,
        preHoldingPct: 0.001,
        postHoldingPct: 0.001,
        exchange: 'BSE',
        formRef: 'Form C / 7(2)',
      },
    },
    {
      id: 'reg30_pit_12',
      timestampIst: '13 Nov, 18:30 IST',
      dateIso: '2026-11-13',
      exchange: 'BSE',
      ticker: 'M&M',
      companyName: 'Mahindra & Mahindra Ltd',
      category: 'KMP & Promoter Trades',
      headline: 'SEBI PIT Form C: Promoter Family Trust executes Inter-Se Transfer of 12,50,000 shares (₹378.8 Cr)',
      keyMetricLabel: 'Inter-Se Transfer',
      keyMetricValue: '₹378.8 Cr (No Free-Float Impact)',
      impact: 'IN-LINE',
      filingSummary:
        'Prudential Management & Services (Promoter Group) transferred 12,50,000 shares via off-market inter-se family trust restructuring with zero change in aggregate promoter group holding (18.6%).',
      earningsReadThrough:
        'Neutral governance/estate planning event; excluded from open-market insider buy/sell sentiment ratios.',
      filingRef: 'BSE/PIT-FORMC/MM/2026-11-13',
      parserSource: 'SEED',
      insiderTrade: {
        id: 'pit_12',
        disclosureDate: '13 Nov 2026',
        disclosureDateIso: '2026-11-13',
        ticker: 'M&M',
        companyName: 'Mahindra & Mahindra Ltd',
        insiderName: 'Prudential Mgmt Trust',
        role: 'Promoter Group',
        isKmpOrDirector: false,
        action: 'INTER-SE TRANSFER',
        quantity: 1250000,
        avgPriceInr: 3030.0,
        dealValueCr: 378.75,
        preHoldingPct: 11.42,
        postHoldingPct: 11.32,
        exchange: 'BSE',
        formRef: 'Form C / 7(2)',
      },
    },
  ];
}
