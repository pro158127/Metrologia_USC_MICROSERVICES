"""Read-only IMAP verifier for messages sent by the staging application."""

from __future__ import annotations

import imaplib
import os
import sys
import time
from email import message_from_bytes
from email.header import decode_header, make_header
from email.policy import default


def decode_subject(message) -> str:
    raw = message.get("Subject", "")
    try:
        return str(make_header(decode_header(raw)))
    except (LookupError, UnicodeError, TypeError):
        return str(raw)


def attachment_names(raw_message: bytes) -> set[str]:
    message = message_from_bytes(raw_message, policy=default)
    found: set[str] = set()
    for part in message.walk():
        name = part.get_filename()
        if name:
            found.add(str(name).strip().casefold())
    return found


def inspect_raw_message(raw_message: bytes) -> tuple[str, set[str]]:
    message = message_from_bytes(raw_message, policy=default)
    return decode_subject(message), attachment_names(raw_message)


def recipient_contains(raw_message: bytes, token: str) -> bool:
    if not token:
        return True
    message = message_from_bytes(raw_message, policy=default)
    recipients = ", ".join(str(value) for value in message.get_all("To", []))
    return token.casefold() in recipients.casefold()


def check_mailbox() -> int:
    host = os.getenv("IMAP_HOST", "imap.gmail.com").strip()
    port = int(os.getenv("IMAP_PORT", "993"))
    username = os.getenv("IMAP_USER", "").strip()
    password = os.getenv("IMAP_PASSWORD", "")
    mailbox = os.getenv("IMAP_MAILBOX", "INBOX").strip() or "INBOX"
    subject_token = os.getenv("IMAP_SUBJECT_CONTAINS", "").strip()
    recipient_token = os.getenv("IMAP_TO_CONTAINS", "").strip()
    required = {
        item.strip().casefold()
        for item in os.getenv("IMAP_REQUIRED_ATTACHMENTS", "").split(",")
        if item.strip()
    }
    timeout = max(1, int(os.getenv("IMAP_TIMEOUT_SECONDS", "90")))
    poll_seconds = max(1, int(os.getenv("IMAP_POLL_SECONDS", "5")))

    if not username or not password or not subject_token:
        print("IMAP_CHECK_CONFIG_ERROR missing_required_settings", file=sys.stderr)
        return 2

    client = None
    try:
        client = imaplib.IMAP4_SSL(host, port, timeout=15)
        client.login(username, password)
        status, _ = client.select(mailbox, readonly=True)
        if status != "OK":
            print("IMAP_CHECK_MAILBOX_ERROR select_failed", file=sys.stderr)
            return 3

        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            status, data = client.search(None, "ALL")
            if status != "OK":
                print("IMAP_CHECK_SEARCH_ERROR search_failed", file=sys.stderr)
                return 4

            identifiers = data[0].split()[-100:] if data and data[0] else []
            for identifier in reversed(identifiers):
                status, fetched = client.fetch(identifier, "(BODY.PEEK[])")
                if status != "OK":
                    continue
                raw = next(
                    (entry[1] for entry in fetched if isinstance(entry, tuple) and isinstance(entry[1], bytes)),
                    None,
                )
                if raw is None:
                    continue
                subject, attachments = inspect_raw_message(raw)
                if subject_token.casefold() not in subject.casefold() or not recipient_contains(raw, recipient_token):
                    continue
                missing = required - attachments
                if missing:
                    print(
                        f"IMAP_CHECK_ATTACHMENT_ERROR missing={len(missing)} found={len(attachments)}",
                        file=sys.stderr,
                    )
                    return 5
                print(f"IMAP_CHECK_OK message_found attachments={len(attachments)}")
                return 0
            time.sleep(poll_seconds)

        print("IMAP_CHECK_TIMEOUT matching_message_not_found", file=sys.stderr)
        return 6
    except imaplib.IMAP4.error:
        print("IMAP_CHECK_AUTH_OR_PROTOCOL_ERROR", file=sys.stderr)
        return 7
    except (OSError, ValueError):
        print("IMAP_CHECK_CONNECTION_ERROR", file=sys.stderr)
        return 8
    finally:
        if client is not None:
            try:
                client.logout()
            except (imaplib.IMAP4.error, OSError):
                pass


if __name__ == "__main__":
    raise SystemExit(check_mailbox())
