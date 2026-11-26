# RFP Evaluation Pipeline

Reads a Pakistan government tender (RFP) PDF and extracts eligibility criteria, evaluation criteria with marks,
bid rules, securities, dates and required documents — every item with its RFP page number — and flags
contradictions for a person to decide. Design: [plan.md](plan.md).

**Status: Phase 1 slice (Part A, digital PDFs, no LLM).** OCR for scanned pages, the LLM stages and the manager
question flow come next.

## Run

    pip install -r requirements.txt
    python -m rfp_pipeline "path/to/rfp.pdf"            # writes output/<name>.json and output/<name>.report.md

## Test

    python -m unittest discover -s tests -t . -v

`tests/test_cdns_rfp.py` checks the full CDNS RFP (P81748) against what a person read from it; it is skipped if the
PDF is not at `~/Downloads/...` (or set `RFP_CDNS_PDF`).

## Layout

| Path | Stage (plan.md) | What it does |
|---|---|---|
| `rfp_pipeline/pdf_reader.py` | 1–3 | Opens the PDF, classifies pages (digital / mixed / scanned, ignoring watermarks), rebuilds lines from positioned text (joins justified words, keeps table columns apart) |
| `rfp_pipeline/cleaning.py` | 4 | Removes repeating headers/footers, reads printed page numbers |
| `rfp_pipeline/structure.py` | 5 | Sections from the printed table of contents (confirmed by headings), paragraphs |
| `rfp_pipeline/profiles/epads.py` | 5–7 | EPADS template: Bid Data Sheet, Eligibility, Evaluation (marks + slabs), Required Services |
| `rfp_pipeline/rules.py` | 6 | Keyword categories, facts stated anywhere (bid security, validity, penalty, uptime …), requirement candidates |
| `rfp_pipeline/normalize.py` | 8 | PKR amounts (Million / Lac / Crore, "/-"), percentages, durations, EPADS dates, slab ranges |
| `rfp_pipeline/pipeline.py` | 8–9 | Merges facts, flags conflicts, links knock-out criteria to scored ones, validates marks |
| `rfp_pipeline/report.py` | 16 | Readable Markdown report |
| `colab/` | §2.2 | Colab model worker with API key (for the LLM stages) |
