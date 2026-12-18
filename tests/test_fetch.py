from __future__ import annotations

import io
import os
import tempfile
import threading
import unittest
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from scripts import _fetch


def build_zip() -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as archive:
        for index in range(3):
            archive.writestr(f"file{index}.xml", os.urandom(300_000))
    return buffer.getvalue()


PAYLOAD = build_zip()


def make_handler(mode: str, state: dict):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):  # keep the test output quiet
            pass

        def do_GET(self):
            state["hits"] += 1
            if mode == "html":
                body = b"<html><body>Access denied</body></html>"
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if mode == "not_found":
                self.send_error(404)
                return

            range_header = self.headers.get("Range")
            if range_header and mode == "cut_with_range":
                start = int(range_header.split("=")[1].rstrip("-"))
                rest = PAYLOAD[start:]
                self.send_response(206)
                self.send_header("Content-Type", "application/zip")
                self.send_header(
                    "Content-Range", f"bytes {start}-{len(PAYLOAD) - 1}/{len(PAYLOAD)}"
                )
                self.send_header("Content-Length", str(len(rest)))
                self.end_headers()
                self.wfile.write(rest)
                return

            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Length", str(len(PAYLOAD)))
            self.end_headers()
            if state["hits"] == 1 and mode in ("cut_with_range", "cut_without_range"):
                self.wfile.write(PAYLOAD[: len(PAYLOAD) * 4 // 10])
                self.wfile.flush()
                self.connection.close()  # the server hangs up at 40 %
            else:
                self.wfile.write(PAYLOAD)

    return Handler


class DownloadZipTests(unittest.TestCase):
    def serve(self, mode: str) -> tuple[str, dict]:
        state = {"hits": 0}
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(mode, state))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 5)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_address[1]}/archive.zip", state

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dest = Path(tmp.name) / "raw" / "archive.zip"
        patcher = mock.patch.object(_fetch.time, "sleep", lambda seconds: None)
        patcher.start()
        self.addCleanup(patcher.stop)

    def assert_clean_success(self):
        self.assertEqual(self.dest.read_bytes(), PAYLOAD)
        self.assertEqual([p.name for p in self.dest.parent.iterdir()], ["archive.zip"])

    def test_normal_download(self):
        url, state = self.serve("ok")
        _fetch.download_zip(url, self.dest)
        self.assertEqual(state["hits"], 1)
        self.assert_clean_success()

    def test_resumes_after_a_cut_connection(self):
        url, state = self.serve("cut_with_range")
        _fetch.download_zip(url, self.dest, attempts=3)
        self.assertEqual(state["hits"], 2)
        self.assert_clean_success()

    def test_restarts_when_the_server_ignores_range(self):
        url, state = self.serve("cut_without_range")
        _fetch.download_zip(url, self.dest, attempts=3)
        self.assertEqual(state["hits"], 2)
        self.assert_clean_success()

    def test_html_answer_is_rejected_and_nothing_is_left_behind(self):
        url, state = self.serve("html")
        with self.assertRaisesRegex(_fetch.DownloadError, "instead of a ZIP"):
            _fetch.download_zip(url, self.dest, attempts=2)
        self.assertEqual(state["hits"], 2)
        self.assertEqual(list(self.dest.parent.iterdir()), [])

    def test_not_found_fails_at_once(self):
        url, state = self.serve("not_found")
        with self.assertRaisesRegex(_fetch.DownloadError, "HTTP 404"):
            _fetch.download_zip(url, self.dest, attempts=5)
        self.assertEqual(state["hits"], 1)
        self.assertFalse(self.dest.exists())

    def test_truncated_zip_is_rejected_even_without_a_size_header(self):
        truncated = self.dest.with_name("truncated.zip.part")
        truncated.parent.mkdir(parents=True)
        truncated.write_bytes(PAYLOAD[: len(PAYLOAD) // 2])
        with self.assertRaises(_fetch.InvalidArchive):
            _fetch._check_zip(truncated)


CSV_PAYLOAD = "titre;description;url\nUne pétition;Texte;https://petitions.assemblee-nationale.fr/initiatives/i-1\n".encode("utf-8")


def make_csv_handler(mode: str):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            body = b"<html><body>Access denied</body></html>" if mode == "html" else CSV_PAYLOAD
            self.send_response(200)
            self.send_header("Content-Type", "text/html" if mode == "html" else "text/csv")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Last-Modified", "Mon, 14 Dec 2026 02:18:12 GMT")
            self.end_headers()
            self.wfile.write(body)

    return Handler


class DownloadCsvTests(unittest.TestCase):
    def serve(self, mode: str) -> str:
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_csv_handler(mode))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 5)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_address[1]}/petitions.csv"

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dest = Path(tmp.name) / "raw" / "petitions.csv"
        patcher = mock.patch.object(_fetch.time, "sleep", lambda seconds: None)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_csv_is_written_with_the_server_date(self):
        _fetch.download_csv(self.serve("csv"), self.dest, header="titre;")
        self.assertEqual(self.dest.read_bytes(), CSV_PAYLOAD)
        # The file keeps the date data.gouv.fr published it: the build prints it as the survey date.
        self.assertEqual(int(self.dest.stat().st_mtime), 1797214692)
        self.assertEqual([p.name for p in self.dest.parent.iterdir()], ["petitions.csv"])

    def test_html_answer_is_rejected_and_nothing_is_left_behind(self):
        with self.assertRaises(_fetch.DownloadError):
            _fetch.download_csv(self.serve("html"), self.dest, header="titre;", attempts=2)
        self.assertFalse(self.dest.parent.exists() and any(self.dest.parent.iterdir()))

    def test_unexpected_header_is_rejected(self):
        with self.assertRaises(_fetch.DownloadError):
            _fetch.download_csv(self.serve("csv"), self.dest, header="nom;", attempts=1)
        self.assertFalse(self.dest.exists())


class OpenDataDatasetsTests(unittest.TestCase):
    def test_amendments_and_questions_stay_zipped(self) -> None:
        from scripts.download_open_data import ARCHIVE_ONLY, DATASETS

        for key in ("amendements", "questions_ecrites", "questions_gouvernement", "questions_orales"):
            self.assertIn(key, DATASETS)
            self.assertIn(key, ARCHIVE_ONLY)
            self.assertTrue(
                DATASETS[key].startswith("https://data.assemblee-nationale.fr/static/openData/repository/17/")
            )

    def test_petitions_are_a_csv_of_data_gouv(self) -> None:
        from scripts.download_open_data import CSV_FILES

        url, header = CSV_FILES["petitions"]
        self.assertEqual(url, "https://data-pipeline-open.s3.sbg.io.cloud.ovh.net/an_petitions/petitions.csv")
        self.assertTrue(header.startswith("titre;description;date_publication;nb_votes"))

    def test_only_petitions_downloads_the_csv(self) -> None:
        from scripts import download_open_data

        with tempfile.TemporaryDirectory() as tmp:
            calls = []
            with mock.patch.object(download_open_data, "download_csv", lambda url, dest, header: calls.append((url, dest))), \
                    mock.patch.object(download_open_data, "download_zip", side_effect=AssertionError("no ZIP")), \
                    mock.patch("sys.argv", ["download_open_data.py", "--out-dir", tmp, "--only", "petitions"]):
                self.assertEqual(download_open_data.main(), 0)
            self.assertEqual(calls, [(download_open_data.CSV_FILES["petitions"][0], Path(tmp) / "petitions.csv")])


if __name__ == "__main__":
    unittest.main()
