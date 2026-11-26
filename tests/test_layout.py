"""Line joining and header/footer removal, on synthetic pages (no PDF needed)."""
import unittest

from rfp_pipeline.cleaning import strip_headers_footers
from rfp_pipeline.models import Line, Page
from rfp_pipeline.pdf_reader import _rows_to_lines


def piece(text, x0, x1, y=100.0, size=11.0, page=1):
    return Line(page=page, x0=x0, y0=y, x1=x1, y1=y + size, text=text, size=size, bold=False)


class RowJoinTest(unittest.TestCase):
    def test_justified_words_are_joined(self):
        lines = _rows_to_lines([piece("Single", 100, 140), piece("Stage-Two", 150, 210), piece("Envelope", 222, 280)])
        self.assertEqual([l.text for l in lines], ["Single Stage-Two Envelope"])

    def test_marks_column_stays_separate(self):
        # measured on the CDNS RFP: criterion text ends 26-30 pt before its marks
        lines = _rows_to_lines([piece("2. Bidders must provide evidence of similar", 65, 733), piece("5", 760, 767)])
        self.assertEqual([l.text for l in lines], ["2. Bidders must provide evidence of similar", "5"])

    def test_yes_column_stays_separate(self):
        lines = _rows_to_lines([piece("7. Bid security in original.", 65, 206), piece("Yes", 729, 748)])
        self.assertEqual(len(lines), 2)

    def test_list_marker_is_joined_to_its_text(self):
        lines = _rows_to_lines([piece("iii)", 70, 85), piece("The proposed Agentic AI platform", 107, 400)])
        self.assertEqual([l.text for l in lines], ["iii) The proposed Agentic AI platform"])

    def test_rows_are_split_by_height(self):
        lines = _rows_to_lines([piece("first", 65, 100, y=100), piece("second", 65, 110, y=120)])
        self.assertEqual([l.text for l in lines], ["first", "second"])


class OcrRowTest(unittest.TestCase):
    def ocr_box(self, text, x0, x1, y0, y1, conf):
        return Line(page=1, x0=x0, y0=y0, x1=x1, y1=y1, text=text, size=y1 - y0, bold=False, source="ocr", conf=conf)

    def test_boxes_of_different_height_on_one_row_are_joined(self):
        # OCR boxes on the same row: tops differ by 4 pt, centres by ~1 pt
        lines = _rows_to_lines([self.ocr_box("1.", 96, 104, 250, 260, 0.99),
                                self.ocr_box("The Sindh People's Housing", 118, 300, 246, 262, 0.95)], ocr=True)
        self.assertEqual([l.text for l in lines], ["1. The Sindh People's Housing"])
        self.assertEqual(lines[0].source, "ocr")
        self.assertEqual(lines[0].conf, 0.95)  # the weakest part counts

    def test_next_ocr_row_stays_separate(self):
        lines = _rows_to_lines([self.ocr_box("first row", 96, 200, 250, 262, 0.9),
                                self.ocr_box("second row", 96, 200, 264, 276, 0.9)], ocr=True)
        self.assertEqual(len(lines), 2)


class HeaderFooterTest(unittest.TestCase):
    def make_pages(self, n=6):
        pages = []
        for i in range(1, n + 1):
            page = Page(number=i, width=595, height=842, kind="digital")
            page.lines = [
                piece(f"Body text of page {i}", 70, 400, y=300, page=i),
                piece("e-Pak Acquisition and Disposal System (EPADS) generated document | © 2026", 31, 278, y=821,
                      size=7, page=i),
                piece(f"Page {i + 10} of 101", 520, 560, y=821, size=7, page=i),
            ]
            pages.append(page)
        return pages

    def test_footer_removed_and_printed_page_read(self):
        pages = self.make_pages()
        summary = strip_headers_footers(pages)
        self.assertTrue(all(len(p.lines) == 1 for p in pages))
        self.assertEqual([p.printed for p in pages], [11, 12, 13, 14, 15, 16])
        self.assertEqual(summary["printed_page_offset"], -10)

    def test_body_text_in_band_but_not_repeating_is_kept(self):
        pages = self.make_pages()
        pages[0].lines.append(piece("A one-off note at the bottom", 70, 300, y=800, page=1))
        strip_headers_footers(pages)
        self.assertIn("A one-off note at the bottom", [l.text for l in pages[0].lines])


if __name__ == "__main__":
    unittest.main()
