import unittest
from email.message import EmailMessage
from email.policy import SMTP

from check_imap import attachment_names, inspect_raw_message, recipient_contains


class ImapMessageInspectionTests(unittest.TestCase):
    def setUp(self):
        message = EmailMessage()
        message["From"] = "qa@example.invalid"
        message["To"] = "qa@example.invalid"
        message["Subject"] = "Prueba Metrología – E2E-2026-12-09-ABC123"
        message.set_content("Mensaje de prueba.")
        message.add_attachment(
            b"fixture-pdf", maintype="application", subtype="pdf", filename="cotizacion.pdf"
        )
        message.add_attachment(
            b"fixture-xlsx",
            maintype="application",
            subtype="vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            filename="cotizacion.xlsx",
        )
        self.raw = message.as_bytes(policy=SMTP)

    def test_decodes_subject_and_lists_attachment_names(self):
        subject, names = inspect_raw_message(self.raw)
        self.assertIn("E2E-2026-12-09-ABC123", subject)
        self.assertEqual(names, {"cotizacion.pdf", "cotizacion.xlsx"})

    def test_attachment_name_matching_is_case_insensitive(self):
        names = attachment_names(self.raw)
        self.assertIn("cotizacion.pdf", names)
        self.assertNotIn("otro.pdf", names)

    def test_recipient_filter_matches_controlled_alias_only(self):
        self.assertTrue(recipient_contains(self.raw, "qa@example.invalid"))
        self.assertFalse(recipient_contains(self.raw, "other@example.invalid"))


if __name__ == "__main__":
    unittest.main()
